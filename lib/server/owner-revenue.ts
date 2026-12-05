import { listAllRecords } from "@/app/api/owner/_shared";
import { type RevenueSubscription } from "@/lib/owner-revenue";
import { priceUsdOf } from "@/lib/membership";

/** Ids of subscriptions marked demo. Empty when the `is_demo` field does not exist yet (migration not applied). */
export async function loadDemoSubscriptionIds(): Promise<Set<string>> {
  try {
    const rows = await listAllRecords<{ id: string }>("subscriptions", { filter: "is_demo = true", fields: "id" });
    return new Set(rows.map((row) => row.id));
  } catch {
    return new Set();
  }
}

/** Authorized and paused subscriptions with the fields the revenue metrics need (`is_demo`/`price_usd` are simply absent before their migrations). `price_usd` is resolved to the USD reference. */
export async function loadRevenueSubscriptions(): Promise<RevenueSubscription[]> {
  const rows = await listAllRecords<RevenueSubscription & { price?: number; currency?: string }>("subscriptions", {
    filter: 'status = "authorized" || status = "paused"',
    fields: "plan_id,status,price_ars,price,currency,price_usd,is_demo",
  });
  return rows.map((row) => ({ plan_id: row.plan_id, status: row.status, price_ars: row.price_ars, is_demo: row.is_demo, price_usd: priceUsdOf(row) }));
}
