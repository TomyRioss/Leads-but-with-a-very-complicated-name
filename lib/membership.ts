import { z } from "zod";
import { businessLimitForPlan, FREE_BUSINESS_LIMIT, FREE_LIMITS, findPlan, subscriptionPlans, UNKNOWN_PLAN_LIMITS, type PlanLimits } from "@/lib/plans";
import { TEAM_MEMBERS_MAX } from "@/lib/teams";

// Membresías manuales y planes custom: tipos, validación y el resolvedor único de límites. Funciones puras (el selfcheck las corre con node plano).

/** Tope de cualquier límite; en negocios, equipo y mails, un valor >= LIMIT_MAX significa "sin tope". */
export const LIMIT_MAX = 1_000_000;
export const CUSTOM_PLAN_ID = "custom";
export const STANDARD_PLAN_IDS = ["starter", "growth"] as const;
export const CURRENCIES = ["ARS", "USD"] as const;
export const BILLING_MODES = ["manual", "mercadopago"] as const;
export type BillingMode = (typeof BILLING_MODES)[number];
export type Currency = (typeof CURRENCIES)[number];

const limit = z.number().int().min(0).max(LIMIT_MAX);
export const limitsSchema = z.object({
  whatsappMonthly: limit.optional(),
  emailMonthly: limit.optional(),
  scheduledMonthly: limit.optional(),
  maxBusinesses: limit.optional(),
  maxTeamMembers: limit.optional(),
}).strict();
/** Overrides stored in subscriptions.custom_limits / plan_templates.limits. A missing key falls back to the plan constants. */
export type CustomLimits = z.infer<typeof limitsSchema>;
export const LIMIT_KEYS = ["whatsappMonthly", "emailMonthly", "scheduledMonthly", "maxBusinesses", "maxTeamMembers"] as const satisfies readonly (keyof CustomLimits)[];

/** Keeps only the valid keys of a stored JSON value (never throws, never trusts the database shape). */
export function parseCustomLimits(raw: unknown): CustomLimits {
  const source = typeof raw === "string" ? safeJson(raw) : raw;
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const result: CustomLimits = {};
  for (const key of LIMIT_KEYS) {
    const parsed = limit.safeParse((source as Record<string, unknown>)[key]);
    if (parsed.success) result[key] = parsed.data;
  }
  return result;
}
function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

export type Entitlements = PlanLimits & { hasPlan: boolean; maxBusinesses: number; maxTeamMembers: number };

const unlimited = (value: number) => (value >= LIMIT_MAX ? Infinity : value);

/**
 * Single resolver of every plan limit. `sub` = the user's newest active subscription (null = no plan).
 * Order: custom_limits override > constants of the plan in the catalog > Growth caps for an unknown plan id.
 */
export function resolveEntitlements(sub: { plan_id?: string; custom_limits?: unknown } | null): Entitlements {
  if (!sub) return { ...FREE_LIMITS, hasPlan: false, maxBusinesses: FREE_BUSINESS_LIMIT, maxTeamMembers: TEAM_MEMBERS_MAX };
  const planId = sub.plan_id ?? "";
  const base = findPlan(subscriptionPlans, planId)?.limits ?? UNKNOWN_PLAN_LIMITS;
  const custom = parseCustomLimits(sub.custom_limits);
  return {
    whatsappMonthly: custom.whatsappMonthly ?? base.whatsappMonthly,
    emailMonthly: custom.emailMonthly === undefined ? base.emailMonthly : unlimited(custom.emailMonthly),
    scheduledMonthly: custom.scheduledMonthly ?? base.scheduledMonthly,
    hasPlan: true,
    maxBusinesses: custom.maxBusinesses === undefined ? businessLimitForPlan(planId) : unlimited(custom.maxBusinesses),
    maxTeamMembers: Math.min(TEAM_MEMBERS_MAX, custom.maxTeamMembers === undefined ? TEAM_MEMBERS_MAX : unlimited(custom.maxTeamMembers)),
  };
}

// ---------- Input validation (owner routes) ----------

const recordId = z.string().regex(/^[A-Za-z0-9]{1,30}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)));

export const planSpecSchema = z.object({
  name: z.string().trim().min(1).max(60),
  credits: z.number().int().min(0).max(LIMIT_MAX),
  price: z.number().min(0).max(1_000_000_000),
  currency: z.enum(CURRENCIES),
  /** USD reference price (informational: the real charge is `price` in ARS). With currency USD it equals `price`. */
  priceUsd: z.number().min(0).max(1_000_000_000).optional(),
  limits: limitsSchema,
}).strict();
export type PlanSpec = z.infer<typeof planSpecSchema>;

export const assignSchema = z.object({
  userId: recordId,
  kind: z.enum(["standard", "custom"]),
  planId: z.enum(STANDARD_PLAN_IDS).optional(),
  templateId: recordId.optional(),
  spec: planSpecSchema.optional(),
  billing: z.enum(BILLING_MODES),
  /** Next renewal (manual) as YYYY-MM-DD; default one month from now. */
  periodEnd: day.optional(),
  /** Last day of access (manual); empty = renews until cancelled. */
  endsAt: day.nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.kind === "standard" && !value.planId) ctx.addIssue({ code: "custom", path: ["planId"], message: "planId" });
  if (value.kind === "custom" && !value.spec) ctx.addIssue({ code: "custom", path: ["spec"], message: "spec" });
  if (value.kind === "custom" && value.billing === "mercadopago" && value.spec?.currency !== "ARS") ctx.addIssue({ code: "custom", path: ["spec", "currency"], message: "ars_only" });
});
export type AssignInput = z.infer<typeof assignSchema>;

export const editSchema = z.object({
  /** Plan label, price and plan id: a manual subscription can change plan freely; a Mercado Pago one keeps its charged price. */
  name: z.string().trim().min(1).max(60).optional(),
  planId: z.enum([...STANDARD_PLAN_IDS, CUSTOM_PLAN_ID]).optional(),
  /** ARS price (manual subscriptions only). */
  price: z.number().min(0).max(1_000_000_000).optional(),
  priceUsd: z.number().min(0).max(1_000_000_000).optional(),
  credits: z.number().int().min(0).max(LIMIT_MAX).optional(),
  limits: limitsSchema.optional(),
  periodEnd: day.optional(),
  endsAt: day.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);
export type EditInput = z.infer<typeof editSchema>;

export const templateSchema = planSpecSchema;

// ---------- Prices (ARS charged, USD reference) ----------

const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Stored shape of a plan price. `price`+`currency` keep the original single-price model (ARS whenever there is an ARS amount;
 * USD only for plans priced in dollars alone, which Mercado Pago cannot charge). `priceUsd` is always the USD reference.
 */
export function pricingOf(priceArs: number, priceUsd: number): { price: number; currency: Currency; priceUsd: number } {
  const ars = Math.max(0, Math.round(priceArs) || 0);
  const usd = Math.max(0, cents(priceUsd || 0));
  return ars > 0 ? { price: ars, currency: "ARS", priceUsd: usd } : { price: usd, currency: "USD", priceUsd: usd };
}

type PriceRow = { plan_id?: string; price?: number; currency?: string; price_ars?: number; price_usd?: number };

/** ARS charged per month of a stored subscription (0 for a plan priced in USD only). */
export const priceArsOf = (row: PriceRow) => (typeof row.price_ars === "number" && row.price_ars > 0 ? row.price_ars : row.currency === "ARS" && typeof row.price === "number" ? Math.max(0, Math.round(row.price)) : 0);

/** USD reference of a stored subscription: its own value, else the dollar price of a USD plan, else the catalog price of Starter/Growth. 0 when unknown. */
export function priceUsdOf(row: PriceRow): number {
  if (typeof row.price_usd === "number" && row.price_usd > 0) return row.price_usd;
  if (row.currency === "USD" && typeof row.price === "number" && row.price > 0) return row.price;
  return findPlan(subscriptionPlans, row.plan_id ?? "")?.priceUsd ?? 0;
}

// ---------- Dates ----------

export const toDay = (date: Date) => date.toISOString().slice(0, 10);

/** Same day next month (clamped to the month end: Jan 31 -> Feb 28). UTC, no DST. */
export function addMonths(date: Date, months: number) {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target;
}

/** "YYYY-MM-DD" -> a PocketBase date ("YYYY-MM-DD 00:00:00.000Z"); "" clears the field. */
export const pbDay = (value: string | null | undefined) => (value ? `${value} 00:00:00.000Z` : "");
