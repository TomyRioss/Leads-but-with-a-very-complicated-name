// Plans are data managed by an external billing system. Nothing here defines the catalog:
// callers pass in the plans they loaded (public ones plus any exclusive to a user).
// All externally agreed plans are monthly: price and credits renew every month, no annual option.

export const PLAN_PERIOD = "month" as const;

export type PlanVisibility = "public" | "private";

/** Monthly caps, month in Buenos Aires time. scheduledMonthly counts WhatsApp messages scheduled this month. */
export type PlanLimits = { whatsappMonthly: number; emailMonthly: number; scheduledMonthly: number };

export type Plan = {
  id: string;
  name: string;
  priceUsd: number;
  /** Monthly price in ARS. Argentina pricing shows this; other markets show priceUsd. */
  priceArs: number;
  /** Credits granted on each monthly renewal. */
  credits: number;
  limits: PlanLimits;
  featured?: boolean;
  /** "private" plans never show on the public pricing page. */
  visibility: PlanVisibility;
  /** Only for private plans: the user the plan was created for. */
  userId?: string;
  period: typeof PLAN_PERIOD;
};

export type SubscriptionPlanId = string;

/** Public plans only (what the pricing page may list). */
export const publicPlans = (plans: readonly Plan[]) => plans.filter((plan) => plan.visibility === "public");

/** Public plans plus the private ones assigned to this user. */
export const plansForUser = (plans: readonly Plan[], userId: string | undefined) =>
  plans.filter((plan) => plan.visibility === "public" || (!!userId && plan.userId === userId));

/** True when the plan is private (exclusive to a user) in the given catalog. */
export const isExclusivePlan = (plans: readonly Plan[], id: string) => findPlan(plans, id)?.visibility === "private";

export const findPlan = (plans: readonly Plan[], id: string) => plans.find((plan) => plan.id === id);

/**
 * Transitional fallback until the external catalog is wired in (see the PocketBase proposal
 * sent with ORQ-1-0044). Existing callers still import these; new code must use the Plan helpers above.
 */
/** PocketBase user id allowed to check out the private "test" plan. Empty = nobody can (plansForUser ignores empty ids). */
export const TEST_PLAN_USER_ID = "68nf1u1buxe7bwo";

const growthLimits: PlanLimits = { whatsappMonthly: 750, emailMonthly: 750, scheduledMonthly: 100 };

export const subscriptionPlans: readonly Plan[] = [
  { id: "starter", name: "Starter", priceUsd: 15, priceArs: 25_000, credits: 350, limits: { whatsappMonthly: 150, emailMonthly: 150, scheduledMonthly: 20 }, featured: false, visibility: "public", period: PLAN_PERIOD },
  { id: "growth", name: "Growth", priceUsd: 50, priceArs: 75_000, credits: 1_750, limits: growthLimits, featured: true, visibility: "public", period: PLAN_PERIOD },
  // Prueba: 20 ARS/month to test real Mercado Pago purchases + Meta Purchase. Private: only TEST_PLAN_USER_ID can check it out.
  { id: "test", name: "Prueba", priceUsd: 0.02, priceArs: 20, credits: 10, limits: { whatsappMonthly: 10, emailMonthly: 10, scheduledMonthly: 2 }, featured: false, visibility: "private", userId: TEST_PLAN_USER_ID, period: PLAN_PERIOD },
];

/** Accounts without an active plan (unchanged pre-plan behavior): 10 schedules count every channel; no monthly email cap. */
export const FREE_LIMITS: PlanLimits = { whatsappMonthly: 100, emailMonthly: Infinity, scheduledMonthly: 10 };
/** ponytail: an active subscription whose plan isn't in this catalog (legacy or Custom) gets Growth caps. Add Custom caps to the catalog when one is agreed. */
export const UNKNOWN_PLAN_LIMITS = growthLimits;
/** Max owned businesses without an active plan. */
export const FREE_BUSINESS_LIMIT = 1;
/** Max owned businesses per plan id. A plan not listed here (legacy, Custom) is unlimited. */
export const PLAN_BUSINESS_LIMITS: Readonly<Record<string, number>> = { starter: 3, growth: 5, test: 1 };
/** planId null = no active plan. Infinity = no cap. */
export const businessLimitForPlan = (planId: string | null): number =>
  planId === null ? FREE_BUSINESS_LIMIT : (PLAN_BUSINESS_LIMITS[planId] ?? Infinity);
/** WhatsApp de Leadta: todo contacto por WhatsApp (ventas, soporte, plan Custom) va a este número. */
export const LEADTA_WHATSAPP = "541171410652";
/** Custom plan: agreed directly over WhatsApp. */
export const CUSTOM_PLAN_WHATSAPP = LEADTA_WHATSAPP;

export function getSubscriptionPlan(id: string) {
  return findPlan(subscriptionPlans, id);
}

/** Seguimiento automático (Lead Suite): todo paso cae como máximo a los FOLLOWUP_MAX_DAYS días del PRIMER contacto con el lead. */
export const FOLLOWUP_MAX_DAYS = 7;
/** Sin plan: 1 seguimiento por lead, al día siguiente del primer contacto. */
export const FOLLOWUP_FREE_MAX_STEPS = 1;
export const FOLLOWUP_FREE_STEPS: readonly number[] = [1];
/** Con plan: hasta 5 seguimientos configurables, todos dentro de FOLLOWUP_MAX_DAYS. */
export const FOLLOWUP_PAID_MAX_STEPS = 5;
/** Días sugeridos al activar con plan. */
export const FOLLOWUP_DEFAULT_STEPS: readonly number[] = [1, 3, 7];
/** Tope de seguimientos por lead según el plan; al bajar de plan se vuelve a evaluar al enviar. */
export const followupMaxSteps = (hasPlan: boolean): number => (hasPlan ? FOLLOWUP_PAID_MAX_STEPS : FOLLOWUP_FREE_MAX_STEPS);

