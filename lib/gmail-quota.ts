// Gmail sending caps. Commercial quota: monthly, per plan (Entitlements.emailMonthly, lib/plans.ts).
// Daily cap: only accounts without an active paid plan (free). Paid plans have no daily cap, only the monthly one.
// Technical pacing (batch size and spacing between emails) lives in lib/server/google-gmail.ts and does not depend on the plan.

/** Emails per day (Buenos Aires time) for accounts without an active plan. */
export const GMAIL_FREE_DAILY_LIMIT = 40;

/** Daily cap for the account; Infinity = no daily cap (paid plan). */
export const gmailDailyCap = (hasPlan: boolean) => (hasPlan ? Infinity : GMAIL_FREE_DAILY_LIMIT);

/** Emails to reserve now: the request trimmed to the daily cap and to what is left of the monthly cap. */
export function gmailReservable(requested: number, { hasPlan, emailMonthly, usedMonth }: { hasPlan: boolean; emailMonthly: number; usedMonth: number }) {
  const monthlyLeft = Number.isFinite(emailMonthly) ? Math.max(0, emailMonthly - usedMonth) : Infinity;
  return Math.max(0, Math.min(gmailDailyCap(hasPlan), monthlyLeft, Math.trunc(requested)));
}
