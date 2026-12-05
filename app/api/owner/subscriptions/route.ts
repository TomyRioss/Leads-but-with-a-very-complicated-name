import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/owner";
import { errorResponse, filterString, listRecords, pocketBaseNotReady, resolveSort, type SubscriptionRecord } from "../_shared";
import { errorTranslator } from "@/lib/server/locale";
import { summarizeSubscriptions } from "@/lib/owner-revenue";
import { loadRevenueSubscriptions } from "@/lib/server/owner-revenue";
import { toView } from "@/lib/server/membership";

const statuses = ["authorized", "paused", "pending", "canceled", "cancelled", "rejected", "creating"];
// UI column → PocketBase sort (the user email lives in a relation and is not sortable).
const sortColumns = { created: "created", plan: "plan_id", status: "status", price: "price_ars", monthlyCredits: "monthly_credits" };
type Row = SubscriptionRecord & Omit<Parameters<typeof toView>[0], keyof SubscriptionRecord> & { is_demo?: boolean; expand?: { user?: { id: string; email: string } } };
// Fields added by the custom-plans / USD migrations simply come back absent while those migrations are not applied.
const FIELDS = "id,user,plan_id,plan_name,status,price_ars,price,price_usd,currency,monthly_credits,external_reference,checkout_url,billing_mode,custom_limits,current_period_end,ends_at,template_id,is_demo,created,expand.user.id,expand.user.email";

function positiveInt(value: string | null, fallback: number, max: number) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, max) : fallback;
}

export async function GET(request: Request) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const status = params.get("status") ?? "";
  if (status && !statuses.includes(status)) return errorResponse(t("ownerStatusInvalid"), 400);
  const q = (params.get("q") ?? "").trim().slice(0, 100);
  const filters = [status && `status = ${filterString(status)}`, q && `user.email ~ ${filterString(q)}`].filter(Boolean);

  try {
    const [result, revenueRows] = await Promise.all([listRecords<Row>("subscriptions", {
      page: positiveInt(params.get("page"), 1, 100_000),
      perPage: positiveInt(params.get("perPage"), 25, 100),
      sort: resolveSort(params.get("sort"), sortColumns, "-created"),
      expand: "user",
      fields: FIELDS,
      ...(filters.length ? { filter: filters.join(" && ") } : {}),
    }), loadRevenueSubscriptions()]);
    return NextResponse.json({
      // Same view as the user drawer's membership (plan, ARS/USD price, billing, limits, dates) plus the owner-list extras.
      items: result.items.map((item) => ({
        ...toView(item),
        userId: item.user,
        userEmail: item.expand?.user?.email ?? "",
        externalReference: item.external_reference,
        isDemo: item.is_demo === true,
        created: item.created,
      })),
      ...(({ mrrArs, mrrUsd }) => ({ mrrArs, mrrUsd }))(summarizeSubscriptions(revenueRows)),
      page: result.page,
      totalPages: result.totalPages,
      totalItems: result.totalItems,
    });
  } catch (error) {
    console.error("Owner subscriptions list failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("ownerSubscriptionsLoadFailed"), 502);
  }
}
