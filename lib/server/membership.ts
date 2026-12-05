import { randomUUID } from "node:crypto";
import { findUserSummary, isNotFound, listRecords } from "@/app/api/owner/_shared";
import { addMonths, CUSTOM_PLAN_ID, parseCustomLimits, pbDay, priceArsOf, priceUsdOf, pricingOf, toDay, type AssignInput, type BillingMode, type CustomLimits, type Currency, type EditInput, type PlanSpec } from "@/lib/membership";
import { findPlan, subscriptionPlans } from "@/lib/plans";
import type { OwnerIdentity } from "@/lib/server/owner";
import { recordOwnerAction } from "@/lib/server/owner-audit";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { createPreapproval, isMercadoPagoConfigured, MercadoPagoError, updatePreapproval } from "@/lib/server/mercadopago";
import { isAlreadyClaimed, preapprovalIdOf } from "@/lib/server/subscriptions";

// Owner-managed memberships: manual assignment (no automatic charge) and custom plans, with Mercado Pago as an optional billing mode.
// Limits are resolved by lib/membership.ts#resolveEntitlements from subscriptions.custom_limits; credits are granted monthly here (manual) or by the MP webhook.

export type MembershipResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

const SUBS = "/api/collections/subscriptions/records";
const TEMPLATES = "/api/collections/plan_templates/records";
const LIVE = ["authorized", "paused", "pending"];
const q = (value: string) => JSON.stringify(value);
const MAX_CATCH_UP_MONTHS = 12;

type Row = {
  id: string;
  user: string;
  plan_id: string;
  plan_name?: string;
  external_reference: string;
  checkout_url?: string;
  status: string;
  price_ars: number;
  monthly_credits: number;
  billing_mode?: string;
  custom_limits?: unknown;
  price?: number;
  price_usd?: number;
  currency?: string;
  current_period_end?: string;
  ends_at?: string;
  template_id?: string;
  created: string;
};

export type MembershipView = {
  id: string;
  planId: string;
  planName: string;
  status: string;
  billing: BillingMode;
  price: number;
  currency: Currency;
  /** Charged per month in ARS (0 for a plan priced in USD only). */
  priceArs: number;
  /** USD reference (informational; Mercado Pago charges ARS). */
  priceUsd: number;
  monthlyCredits: number;
  limits: CustomLimits;
  periodEnd: string;
  endsAt: string;
  templateId: string;
  checkoutUrl: string;
  /** True when a manual subscription is past its `endsAt` (no access anymore). */
  expired: boolean;
};

const day = (value: string | undefined) => (value ? value.slice(0, 10) : "");
const billingOf = (row: Row): BillingMode => (row.billing_mode === "manual" || row.billing_mode === "mercadopago" ? row.billing_mode : preapprovalIdOf(row.external_reference) ? "mercadopago" : "manual");

export function toView(row: Row): MembershipView {
  const catalog = findPlan(subscriptionPlans, row.plan_id);
  const currency: Currency = row.currency === "USD" ? "USD" : "ARS";
  const endsAt = day(row.ends_at);
  return {
    id: row.id,
    planId: row.plan_id,
    planName: row.plan_name || catalog?.name || row.plan_id,
    status: row.status,
    billing: billingOf(row),
    price: typeof row.price === "number" && row.price > 0 ? row.price : row.price_ars,
    currency,
    priceArs: priceArsOf(row),
    priceUsd: priceUsdOf(row),
    monthlyCredits: row.monthly_credits,
    limits: parseCustomLimits(row.custom_limits),
    periodEnd: day(row.current_period_end),
    endsAt,
    templateId: row.template_id ?? "",
    checkoutUrl: row.status === "creating" ? row.checkout_url ?? "" : "",
    expired: Boolean(endsAt) && Date.parse(`${endsAt}T00:00:00Z`) <= Date.now() && row.status === "authorized",
  };
}

/** Newest subscription that matters for the owner: live ones, or an MP checkout still waiting for payment. */
export async function getMembership(userId: string) {
  const filter = `user = ${q(userId)} && (${[...LIVE, "creating"].map((status) => `status = ${q(status)}`).join(" || ")})`;
  const result = await listRecords<Row>("subscriptions", { perPage: 1, skipTotal: 1, sort: "-created", filter });
  return result.items[0] ? toView(result.items[0]) : null;
}

async function liveCount(userId: string) {
  const filter = `user = ${q(userId)} && (${LIVE.map((status) => `status = ${q(status)}`).join(" || ")})`;
  return (await listRecords<Row>("subscriptions", { perPage: 1, skipTotal: 1, filter, fields: "id" })).items.length;
}

/** Credits of one period, once: the unique `payment_id` row is claimed first so retries (or two renewals) never pay twice. */
async function grantMonthlyCredits(row: { id: string; user: string; monthly_credits: number }, periodKey: string) {
  if (row.monthly_credits <= 0) return false;
  const user = await pocketBaseFetch<{ credits?: number }>(`/api/collections/users/records/${row.user}?fields=credits`);
  let claim: { id: string };
  try {
    claim = await pocketBaseFetch<{ id: string }>("/api/collections/subscription_payments/records", {
      method: "POST",
      body: JSON.stringify({ subscription: row.id, user: row.user, payment_id: `manual_${row.id}_${periodKey}`, status: "processing", amount_ars: 0, credits: row.monthly_credits, balance_before: Math.max(0, user.credits ?? 0) }),
    });
  } catch (error) {
    if (isAlreadyClaimed(error)) return false;
    throw error;
  }
  try {
    await pocketBaseFetch(`/api/collections/users/records/${row.user}`, { method: "PATCH", body: JSON.stringify({ "credits+": row.monthly_credits }) });
  } catch (error) {
    await pocketBaseFetch(`/api/collections/subscription_payments/records/${claim.id}`, { method: "DELETE" }).catch(() => undefined);
    throw error;
  }
  await pocketBaseFetch(`/api/collections/subscription_payments/records/${claim.id}`, { method: "PATCH", body: JSON.stringify({ status: "processed" }) });
  return true;
}

/** Abandoned MP checkouts of the user are closed before a new one is created (best effort on the Mercado Pago side). */
async function closePendingCheckouts(userId: string) {
  const pending = await listRecords<Row>("subscriptions", { perPage: 20, skipTotal: 1, filter: `user = ${q(userId)} && status = "creating"`, fields: "id,external_reference" });
  for (const row of pending.items) {
    const preapprovalId = preapprovalIdOf(row.external_reference);
    if (preapprovalId) await updatePreapproval(preapprovalId, "cancelled").catch(() => undefined);
    await pocketBaseFetch(`${SUBS}/${row.id}`, { method: "PATCH", body: JSON.stringify({ status: "canceled" }) });
  }
}

function resolveSpec(input: AssignInput): { planId: string; spec: PlanSpec; custom: CustomLimits } | null {
  if (input.kind === "standard") {
    const plan = input.planId ? findPlan(subscriptionPlans, input.planId) : undefined;
    return plan ? { planId: plan.id, spec: { name: plan.name, credits: plan.credits, price: plan.priceArs, currency: "ARS", priceUsd: plan.priceUsd, limits: {} }, custom: {} } : null;
  }
  return input.spec ? { planId: CUSTOM_PLAN_ID, spec: input.spec, custom: input.spec.limits } : null;
}

export type AssignResult = { membership: MembershipView; checkoutUrl: string };

export async function assignMembership(request: Request, owner: OwnerIdentity, input: AssignInput, backUrl: string): Promise<MembershipResult<AssignResult>> {
  const user = await findUserSummary(input.userId).catch(() => null);
  if (!user) return fail(404, "ownerUserNotFound");
  const resolved = resolveSpec(input);
  if (!resolved) return fail(400, "ownerInvalidData");
  const { planId, spec, custom } = resolved;
  if (await liveCount(user.id)) return fail(409, "ownerSubscriptionExists");

  const now = new Date();
  const base = {
    user: user.id,
    plan_id: planId,
    plan_name: spec.name,
    price: spec.price,
    currency: spec.currency,
    price_usd: spec.currency === "USD" ? spec.price : spec.priceUsd ?? 0,
    price_ars: spec.currency === "ARS" ? Math.round(spec.price) : 0,
    monthly_credits: spec.credits,
    custom_limits: custom,
    template_id: input.templateId ?? "",
  };

  try {
    if (input.billing === "manual") {
      const row = await pocketBaseFetch<Row>(SUBS, {
        method: "POST",
        body: JSON.stringify({
          ...base,
          external_reference: `manual_${randomUUID()}`,
          status: "authorized",
          billing_mode: "manual",
          current_period_end: pbDay(input.periodEnd ?? toDay(addMonths(now, 1))),
          ends_at: pbDay(input.endsAt),
        }),
      });
      // The first month is credited right away; the daily renewal job grants the following ones.
      await grantMonthlyCredits(row, toDay(now));
      await recordOwnerAction(request, owner, { action: "subscription.assign", targetType: "subscription", targetId: row.id, targetLabel: `${user.email} · ${spec.name}`, details: { billing: { before: "", after: "manual" }, planId: { before: "", after: planId }, credits: { before: 0, after: spec.credits }, priceArs: { before: 0, after: spec.currency === "ARS" ? Math.round(spec.price) : 0 }, priceUsd: { before: 0, after: spec.currency === "USD" ? spec.price : spec.priceUsd ?? 0 } } });
      return { ok: true, value: { membership: toView(row), checkoutUrl: "" } };
    }

    // Mercado Pago: recurring link with the agreed price (ARS). The plan activates when the first charge is approved (webhook).
    if (!isMercadoPagoConfigured()) return fail(503, "ownerMembershipPaymentsUnavailable");
    if (spec.currency !== "ARS" || spec.price <= 0) return fail(400, "ownerMembershipPriceRequired");
    await closePendingCheckouts(user.id);
    const preapproval = await createPreapproval({ reason: `Leadta ${spec.name}`, userId: user.id, email: user.email, amountArs: Math.round(spec.price), backUrl });
    if (!preapproval.id || !preapproval.init_point) return fail(502, "ownerSubscriptionCreateFailed");
    const row = await pocketBaseFetch<Row>(SUBS, {
      method: "POST",
      body: JSON.stringify({ ...base, price_ars: Math.round(spec.price), external_reference: `mp_${preapproval.id}`, checkout_url: preapproval.init_point, status: "creating", billing_mode: "mercadopago", ends_at: "" }),
    });
    await recordOwnerAction(request, owner, { action: "subscription.assign", targetType: "subscription", targetId: row.id, targetLabel: `${user.email} · ${spec.name}`, details: { billing: { before: "", after: "mercadopago" }, planId: { before: "", after: planId }, credits: { before: 0, after: spec.credits }, priceArs: { before: 0, after: Math.round(spec.price) }, priceUsd: { before: 0, after: spec.priceUsd ?? 0 } } });
    return { ok: true, value: { membership: toView(row), checkoutUrl: preapproval.init_point } };
  } catch (error) {
    console.error("Owner membership assign failed:", error instanceof Error ? error.name : "unknown");
    return fail(error instanceof MercadoPagoError && error.status === 503 ? 503 : 502, error instanceof MercadoPagoError && error.status === 503 ? "ownerMembershipPaymentsUnavailable" : "ownerSubscriptionCreateFailed");
  }
}

/** Edits limits, monthly credits, renewal date or end date of a live subscription (any billing mode; price of MP ones is not editable). */
export async function editMembership(request: Request, owner: OwnerIdentity, id: string, input: EditInput): Promise<MembershipResult<MembershipView>> {
  let row: Row;
  try {
    row = await pocketBaseFetch<Row>(`${SUBS}/${id}`);
  } catch (error) {
    return isNotFound(error) ? fail(404, "ownerSubscriptionNotFound") : fail(502, "ownerSubscriptionLoadFailed");
  }
  if (![...LIVE, "creating"].includes(row.status)) return fail(409, "ownerSubscriptionNotFound");
  const manual = billingOf(row) === "manual";
  const before = { planId: row.plan_id, name: row.plan_name || row.plan_id, priceArs: priceArsOf(row), priceUsd: priceUsdOf(row) };
  // Mercado Pago charges the amount agreed in the preapproval: the ARS price of a linked subscription cannot be edited here.
  if (!manual && input.price !== undefined && Math.round(input.price) !== before.priceArs) return fail(409, "ownerMembershipPriceLocked");
  const patch: Record<string, unknown> = {};
  const details: Record<string, { before: unknown; after: unknown }> = {};
  if (input.planId !== undefined && input.planId !== row.plan_id) {
    patch.plan_id = input.planId;
    details.planId = { before: row.plan_id, after: input.planId };
  }
  const catalogName = input.planId && input.planId !== CUSTOM_PLAN_ID ? findPlan(subscriptionPlans, input.planId)?.name : undefined;
  const name = input.name ?? catalogName;
  if (name !== undefined && name !== before.name) {
    patch.plan_name = name;
    details.planName = { before: before.name, after: name };
  }
  if (input.price !== undefined || input.priceUsd !== undefined) {
    const pricing = pricingOf(manual ? input.price ?? before.priceArs : before.priceArs, input.priceUsd ?? before.priceUsd);
    if (manual) Object.assign(patch, { price: pricing.price, currency: pricing.currency, price_ars: pricing.currency === "ARS" ? pricing.price : 0 });
    patch.price_usd = pricing.priceUsd;
    const afterArs = manual ? (pricing.currency === "ARS" ? pricing.price : 0) : before.priceArs;
    if (afterArs !== before.priceArs) details.priceArs = { before: before.priceArs, after: afterArs };
    if (pricing.priceUsd !== before.priceUsd) details.priceUsd = { before: before.priceUsd, after: pricing.priceUsd };
  }
  if (input.credits !== undefined) patch.monthly_credits = input.credits;
  if (input.limits !== undefined) patch.custom_limits = input.limits;
  if (input.periodEnd !== undefined) patch.current_period_end = pbDay(input.periodEnd);
  if (input.endsAt !== undefined) patch.ends_at = pbDay(input.endsAt);
  try {
    const saved = await pocketBaseFetch<Row>(`${SUBS}/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    const account = await findUserSummary(row.user).catch(() => null);
    await recordOwnerAction(request, owner, { action: "subscription.plan", targetType: "subscription", targetId: row.id, targetLabel: `${account?.email ?? row.user} · ${row.plan_name || row.plan_id}`, details: { ...details, ...(input.credits !== undefined ? { credits: { before: row.monthly_credits, after: input.credits } } : {}), ...(input.limits !== undefined ? { limits: { before: JSON.stringify(parseCustomLimits(row.custom_limits)), after: JSON.stringify(input.limits) } } : {}), ...(input.periodEnd !== undefined ? { periodEnd: { before: day(row.current_period_end), after: input.periodEnd } } : {}), ...(input.endsAt !== undefined ? { endsAt: { before: day(row.ends_at), after: input.endsAt ?? "" } } : {}) } });
    return { ok: true, value: toView({ ...row, ...saved }) };
  } catch (error) {
    console.error("Owner membership edit failed:", error instanceof Error ? error.name : "unknown");
    return fail(502, "ownerSubscriptionSaveFailed");
  }
}

// ---------- Renewals (manual subscriptions) ----------

/**
 * Grants the monthly credits of every manual subscription whose renewal date passed and moves the date one month ahead.
 * Idempotent: each month's grant is claimed by a unique payment id, so a rerun (or two instances) never pays twice.
 * A manual subscription whose end date arrived is closed ("canceled") instead of renewed.
 */
export async function renewManualSubscriptions(deadline: number, now = new Date()) {
  const summary = { renewed: 0, granted: 0, ended: 0 };
  const filter = `billing_mode = "manual" && status = "authorized" && current_period_end != "" && current_period_end <= ${q(now.toISOString().replace("T", " "))}`;
  for (let round = 0; round < 20 && Date.now() < deadline; round++) {
    const due = await listRecords<Row>("subscriptions", { perPage: 50, skipTotal: 1, sort: "current_period_end", filter });
    if (!due.items.length) break;
    for (const row of due.items) {
      if (Date.now() >= deadline) return summary;
      let periodEnd = new Date((row.current_period_end ?? "").replace(" ", "T"));
      if (Number.isNaN(periodEnd.getTime())) continue;
      const endsAt = row.ends_at ? new Date(row.ends_at.replace(" ", "T")) : null;
      for (let step = 0; step < MAX_CATCH_UP_MONTHS && periodEnd <= now; step++) {
        if (endsAt && endsAt <= periodEnd) {
          await pocketBaseFetch(`${SUBS}/${row.id}`, { method: "PATCH", body: JSON.stringify({ status: "canceled" }) });
          summary.ended++;
          break;
        }
        if (await grantMonthlyCredits(row, toDay(periodEnd))) summary.granted++;
        periodEnd = addMonths(periodEnd, 1);
        await pocketBaseFetch(`${SUBS}/${row.id}`, { method: "PATCH", body: JSON.stringify({ current_period_end: pbDay(toDay(periodEnd)) }) });
        summary.renewed++;
      }
    }
  }
  return summary;
}

// ---------- Templates ----------

export type TemplateView = { id: string; name: string; credits: number; price: number; currency: Currency; priceUsd: number; limits: CustomLimits };
type TemplateRow = { id: string; name: string; credits: number; price: number; price_usd?: number; currency: string; limits?: unknown };
const toTemplate = (row: TemplateRow): TemplateView => {
  const currency: Currency = row.currency === "USD" ? "USD" : "ARS";
  return { id: row.id, name: row.name, credits: row.credits, price: row.price, currency, priceUsd: typeof row.price_usd === "number" && row.price_usd > 0 ? row.price_usd : currency === "USD" ? row.price : 0, limits: parseCustomLimits(row.limits) };
};
const templateBody = (spec: PlanSpec) => JSON.stringify({ name: spec.name, credits: spec.credits, price: spec.price, currency: spec.currency, price_usd: spec.currency === "USD" ? spec.price : spec.priceUsd ?? 0, limits: spec.limits });

export async function listTemplates(): Promise<TemplateView[]> {
  const result = await listRecords<TemplateRow>("plan_templates", { perPage: 200, skipTotal: 1, sort: "name" });
  return result.items.map(toTemplate);
}

function templateError(error: unknown) {
  if (error instanceof PocketBaseRequestError && error.status === 400 && error.detail.includes("validation_not_unique")) return fail(409, "ownerTemplateNameTaken");
  if (isNotFound(error)) return fail(404, "ownerTemplateNotFound");
  console.error("Owner template failed:", error instanceof Error ? error.name : "unknown");
  return fail(502, "ownerTemplateSaveFailed");
}

export async function createTemplate(request: Request, owner: OwnerIdentity, spec: PlanSpec): Promise<MembershipResult<TemplateView>> {
  try {
    const row = await pocketBaseFetch<TemplateRow>(TEMPLATES, { method: "POST", body: templateBody(spec) });
    await recordOwnerAction(request, owner, { action: "subscription.plan", targetType: "subscription", targetId: row.id, targetLabel: spec.name, details: { template: { before: "", after: spec.name } } });
    return { ok: true, value: toTemplate(row) };
  } catch (error) {
    return templateError(error);
  }
}

export async function updateTemplate(request: Request, owner: OwnerIdentity, id: string, spec: PlanSpec): Promise<MembershipResult<TemplateView>> {
  try {
    const row = await pocketBaseFetch<TemplateRow>(`${TEMPLATES}/${id}`, { method: "PATCH", body: templateBody(spec) });
    await recordOwnerAction(request, owner, { action: "subscription.plan", targetType: "subscription", targetId: id, targetLabel: spec.name, details: { template: { before: "", after: spec.name } } });
    return { ok: true, value: toTemplate(row) };
  } catch (error) {
    return templateError(error);
  }
}

export async function deleteTemplate(request: Request, owner: OwnerIdentity, id: string): Promise<MembershipResult<{ ok: true }>> {
  try {
    const row = await pocketBaseFetch<TemplateRow>(`${TEMPLATES}/${id}?fields=id,name`);
    // Subscriptions keep their own copy of the limits: deleting a template never changes an assigned plan.
    await pocketBaseFetch(`${TEMPLATES}/${id}`, { method: "DELETE" });
    await recordOwnerAction(request, owner, { action: "subscription.plan", targetType: "subscription", targetId: id, targetLabel: row.name, details: { template: { before: row.name, after: "" } } });
    return { ok: true, value: { ok: true } };
  } catch (error) {
    return templateError(error);
  }
}
