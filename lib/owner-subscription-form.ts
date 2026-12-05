import { LIMIT_KEYS, LIMIT_MAX, pricingOf, type BillingMode, type CustomLimits, type PlanSpec } from "@/lib/membership";
import { PLAN_BUSINESS_LIMITS, findPlan, subscriptionPlans, type Plan } from "@/lib/plans";

// Form logic of the owner "Nueva suscripción" / "Editar suscripción" drawer. Pure functions (the selfcheck runs them with plain node).

export type LimitKey = (typeof LIMIT_KEYS)[number];
export type PlanDraft = {
  name: string;
  credits: string;
  /** Charged per month (Mercado Pago and manual). */
  priceArs: string;
  /** USD reference (informational). */
  priceUsd: string;
  limits: Record<LimitKey, string>;
};
/** i18n key suffix of the message shown next to a field. */
export type FieldError = "required" | "integer" | "number" | "range" | "priceRequired" | "mpNeedsArs";
export type DraftErrors = Partial<Record<"name" | "credits" | "priceArs" | "priceUsd" | LimitKey, FieldError>>;

const growth = findPlan(subscriptionPlans, "growth");
const text = (value: number | undefined) => (value === undefined ? "" : String(value));

/** Growth-like defaults for a plan made from scratch, so the owner sees the caps that would apply. */
export const blankDraft = (): PlanDraft => draftOfPlan(growth!, "");

/** A catalog plan as form values. Limits are the ones the plan enforces today. */
export function draftOfPlan(plan: Plan, name = plan.name): PlanDraft {
  return {
    name,
    credits: String(plan.credits),
    priceArs: String(plan.priceArs),
    priceUsd: String(plan.priceUsd),
    limits: {
      whatsappMonthly: String(plan.limits.whatsappMonthly),
      emailMonthly: String(plan.limits.emailMonthly),
      scheduledMonthly: String(plan.limits.scheduledMonthly),
      maxBusinesses: text(PLAN_BUSINESS_LIMITS[plan.id]),
      maxTeamMembers: "",
    },
  };
}

export const limitTexts = (limits: CustomLimits): Record<LimitKey, string> =>
  Object.fromEntries(LIMIT_KEYS.map((key) => [key, text(limits[key])])) as Record<LimitKey, string>;

/** A template or stored plan as form values. */
export function draftOfValues(value: { name: string; credits: number; priceArs: number; priceUsd: number; limits: CustomLimits }): PlanDraft {
  return { name: value.name, credits: String(value.credits), priceArs: value.priceArs ? String(value.priceArs) : "", priceUsd: value.priceUsd ? String(value.priceUsd) : "", limits: limitTexts(value.limits) };
}

/** True when the draft is exactly the catalog plan, so it can be assigned as the standard plan instead of a custom one. */
export function isCatalogDraft(draft: PlanDraft, planId: string): boolean {
  const plan = findPlan(subscriptionPlans, planId);
  return plan ? JSON.stringify(normalize(draft)) === JSON.stringify(normalize(draftOfPlan(plan))) : false;
}
const normalize = (draft: PlanDraft) => ({ ...draft, name: draft.name.trim(), limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, draft.limits[key].trim()])) });

function whole(raw: string, max: number): { value: number } | { error: FieldError } {
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) return { error: "number" };
  if (!Number.isInteger(value)) return { error: "integer" };
  return value < 0 || value > max ? { error: "range" } : { value };
}
function money(raw: string): { value: number } | { error: FieldError } {
  if (raw.trim() === "") return { value: 0 };
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) return { error: "number" };
  return value < 0 || value > 1_000_000_000 ? { error: "range" } : { value };
}

export type ParsedDraft = { ok: true; spec: PlanSpec } | { ok: false; errors: DraftErrors };

/**
 * Validates the draft the same way the API does and builds the plan spec. A blank limit means "plan default" and is omitted.
 * Needs at least one price (ARS or USD); Mercado Pago needs the ARS one (it only charges pesos).
 */
export function parseDraft(draft: PlanDraft, billing: BillingMode): ParsedDraft {
  const errors: DraftErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "required";
  else if (name.length > 60) errors.name = "range";

  const credits = draft.credits.trim() === "" ? ({ error: "required" } as const) : whole(draft.credits, LIMIT_MAX);
  if ("error" in credits) errors.credits = credits.error;

  const ars = money(draft.priceArs);
  const usd = money(draft.priceUsd);
  if ("error" in ars) errors.priceArs = ars.error;
  if ("error" in usd) errors.priceUsd = usd.error;
  if (!errors.priceArs && !errors.priceUsd && "value" in ars && "value" in usd) {
    if (Math.round(ars.value) <= 0 && usd.value <= 0) errors.priceArs = "priceRequired";
    else if (billing === "mercadopago" && Math.round(ars.value) <= 0) errors.priceArs = "mpNeedsArs";
  }

  const limits: CustomLimits = {};
  for (const key of LIMIT_KEYS) {
    if (draft.limits[key].trim() === "") continue;
    const parsed = whole(draft.limits[key], LIMIT_MAX);
    if ("error" in parsed) errors[key] = parsed.error;
    else limits[key] = parsed.value;
  }

  if (Object.keys(errors).length > 0 || "error" in credits || "error" in ars || "error" in usd) return { ok: false, errors };
  return { ok: true, spec: { name, credits: credits.value, ...pricingOf(ars.value, usd.value), limits } };
}
