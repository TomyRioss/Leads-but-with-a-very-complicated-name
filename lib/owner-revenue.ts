// Owner revenue metrics. Demo subscriptions (is_demo) never count as income: not in MRR, active count, plan breakdown or 30-day revenue.
// A missing `is_demo` (migration not applied yet) reads as false.

export type RevenueSubscription = { plan_id: string; status: string; price_ars?: number; is_demo?: boolean };
export type RevenuePayment = { amount_ars?: number; subscription?: string };

export type PlanRevenue = { planId: string; count: number; mrrArs: number };

/** MRR, active/paused counts and per-plan breakdown over authorized and paused subscriptions, skipping demo ones. */
export function summarizeSubscriptions(subscriptions: RevenueSubscription[]) {
  const plans = new Map<string, PlanRevenue>();
  let mrrArs = 0;
  let activeSubscriptions = 0;
  let pausedSubscriptions = 0;
  for (const subscription of subscriptions) {
    if (subscription.is_demo === true) continue;
    if (subscription.status === "paused") {
      pausedSubscriptions++;
      continue;
    }
    if (subscription.status !== "authorized") continue;
    const price = subscription.price_ars || 0;
    activeSubscriptions++;
    mrrArs += price;
    const entry = plans.get(subscription.plan_id) ?? { planId: subscription.plan_id, count: 0, mrrArs: 0 };
    entry.count++;
    entry.mrrArs += price;
    plans.set(subscription.plan_id, entry);
  }
  return { mrrArs, activeSubscriptions, pausedSubscriptions, planBreakdown: [...plans.values()] };
}

/** Sum of processed payments, skipping those that belong to a demo subscription. */
export function sumRevenue(payments: RevenuePayment[], demoSubscriptionIds: ReadonlySet<string>) {
  let total = 0;
  for (const payment of payments) {
    if (payment.subscription && demoSubscriptionIds.has(payment.subscription)) continue;
    total += payment.amount_ars || 0;
  }
  return total;
}
