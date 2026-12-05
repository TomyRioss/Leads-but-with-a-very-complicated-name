import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/owner";
import { listAllRecords, listRecords, normalizeCredits, pocketBaseDate, pocketBaseNotReady } from "../_shared";
import { errorTranslator } from "@/lib/server/locale";
import { sumRevenue, summarizeSubscriptions } from "@/lib/owner-revenue";
import { loadDemoSubscriptionIds, loadRevenueSubscriptions } from "@/lib/server/owner-revenue";

const day = 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;

  const since = `"${pocketBaseDate(new Date(Date.now() - 30 * day))}"`;
  try {
    const [subscriptions, demoIds, totalUsers, newUsers, users, payments] = await Promise.all([
      loadRevenueSubscriptions(),
      loadDemoSubscriptionIds(),
      listRecords("users", { perPage: 1, fields: "id" }),
      listRecords("users", { perPage: 1, fields: "id", filter: `created >= ${since}` }),
      listAllRecords<{ credits?: number }>("users", { fields: "credits" }),
      // "processed" is the status of a payment already credited.
      listAllRecords<{ amount_ars?: number; subscription?: string }>("subscription_payments", {
        filter: `status = "processed" && created >= ${since}`,
        fields: "amount_ars,subscription",
      }),
    ]);

    const { mrrArs, activeSubscriptions, pausedSubscriptions, planBreakdown } = summarizeSubscriptions(subscriptions);

    return NextResponse.json({
      mrrArs,
      activeSubscriptions,
      pausedSubscriptions,
      totalUsers: totalUsers.totalItems,
      newUsers30d: newUsers.totalItems,
      creditsInCirculation: users.reduce((sum, user) => sum + normalizeCredits(user.credits), 0),
      revenue30dArs: sumRevenue(payments, demoIds),
      planBreakdown,
    });
  } catch (error) {
    console.error("Owner overview failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: t("ownerMetricsFailed") }, { status: 502 });
  }
}
