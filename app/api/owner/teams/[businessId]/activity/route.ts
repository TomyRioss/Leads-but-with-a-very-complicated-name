import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/owner";
import { errorTranslator } from "@/lib/server/locale";
import { ACTIVITY_MAX_PAGE, isTeamAction, listTeamActivity, parseDateParam } from "@/lib/server/owner-teams";
import { errorResponse, isValidRecordId, pocketBaseNotReady } from "../../../_shared";

/** GET ?member=<userId>&action=&from=&to=&page= → timeline de actividad del equipo de un negocio, 25 por página (solo owner). */
export async function GET(request: Request, { params }: { params: Promise<{ businessId: string }> }) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;
  const { businessId } = await params;
  if (!isValidRecordId(businessId)) return errorResponse(t("ownerInvalidData"), 400);

  const search = new URL(request.url).searchParams;
  const member = (search.get("member") ?? "").trim();
  const action = (search.get("action") ?? "").trim();
  const from = parseDateParam(search.get("from"), false);
  const to = parseDateParam(search.get("to"), true);
  if ((member && !isValidRecordId(member)) || (action && !isTeamAction(action))) return errorResponse(t("ownerInvalidData"), 400);
  if (from === undefined || to === undefined || (from && to && from > to)) return errorResponse(t("ownerInvalidData"), 400);
  const page = Number.parseInt(search.get("page") ?? "1", 10);
  if (!Number.isInteger(page) || page < 1 || page > ACTIVITY_MAX_PAGE) return errorResponse(t("invalidPage"), 400);

  try {
    const result = await listTeamActivity({ businessId, member, action, from, to, page });
    if (!result) return errorResponse(t("generic"), 404);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Owner team activity failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("generic"), 502);
  }
}
