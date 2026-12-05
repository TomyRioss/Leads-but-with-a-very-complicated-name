import { listAllRecords } from "@/app/api/owner/_shared";
import { type RevenueSubscription } from "@/lib/owner-revenue";

/** Ids of subscriptions marked demo. Empty when the `is_demo` field does not exist yet (migration not applied). */
export async function loadDemoSubscriptionIds(): Promise<Set<string>> {
  try {
    const rows = await listAllRecords<{ id: string }>("subscriptions", { filter: "is_demo = true", fields: "id" });
    return new Set(rows.map((row) => row.id));
  } catch {
    return new Set();
  }
}

/** Authorized and paused subscriptions with the fields the revenue metrics need (`is_demo` is simply absent before the migration). */
export function loadRevenueSubscriptions() {
  return listAllRecords<RevenueSubscription>("subscriptions", {
    filter: 'status = "authorized" || status = "paused"',
    fields: "plan_id,status,price_ars,is_demo",
  });
}
