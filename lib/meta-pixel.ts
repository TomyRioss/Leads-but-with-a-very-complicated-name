/** Meta Pixel of Leadta. A constant in code on purpose (project rule: limits and constants live in code, not in .env). */
export const META_PIXEL_ID = "2888043774911379";

/** The pixel loads only when NEXT_PUBLIC_META_PIXEL_ENABLED=1 (production), so development and tests do not pollute the Meta data. */
export const isMetaPixelEnabled = () => process.env.NEXT_PUBLIC_META_PIXEL_ENABLED === "1";
/** Pixel ID: NEXT_PUBLIC_META_PIXEL_ID / META_PIXEL_ID when set, otherwise the constant. */
export const metaPixelId = () => (process.env.NEXT_PUBLIC_META_PIXEL_ID || process.env.META_PIXEL_ID || "").trim() || META_PIXEL_ID;

/** Query params the confirm route adds to its success redirect so the browser can send one Subscribe event. */
export const MP_SUBSCRIBED_PARAM = "mp_subscribed";
export const MP_REF_PARAM = "mp_ref";
const MP_REF = /^[A-Za-z0-9_-]{1,64}$/;
const MP_PLAN = /^[A-Za-z0-9_-]{1,64}$/;

/** Success redirect target after an authorized Mercado Pago subscription: carries the plan and the preapproval id (event id for dedupe). */
export function subscribedRedirectPath(path: string, planId: string, preapprovalId: string) {
  if (!MP_PLAN.test(planId) || !MP_REF.test(preapprovalId)) return path;
  return `${path}?${MP_SUBSCRIBED_PARAM}=${encodeURIComponent(planId)}&${MP_REF_PARAM}=${encodeURIComponent(preapprovalId)}`;
}

/** Reads and validates the Subscribe params of the current URL; null when absent or malformed. */
export function readSubscribedParams(search: URLSearchParams) {
  const planId = search.get(MP_SUBSCRIBED_PARAM) ?? "";
  const ref = search.get(MP_REF_PARAM) ?? "";
  return MP_PLAN.test(planId) && MP_REF.test(ref) ? { planId, ref } : null;
}
