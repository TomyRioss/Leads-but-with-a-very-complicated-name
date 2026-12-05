import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/owner";
import { errorTranslator } from "@/lib/server/locale";
import { activityCsvTable, businessesCsvTable, isTeamAction, isTeamRange, loadTeamsOverview, parseDateParam, sellersCsvTable, tableToCsv } from "@/lib/server/owner-teams";
import { buildTableXlsx, XLSX_CONTENT_TYPE } from "@/lib/server/table-xlsx";
import { errorResponse, isValidRecordId, pocketBaseNotReady } from "../../_shared";

const TYPES = ["activity", "sellers", "businesses"] as const;

/** GET ?type=activity&business=&member=&action=&from=&to= | ?type=sellers|businesses&range= → CSV (solo owner); con &format=xlsx → XLSX con las mismas filas. */
export async function GET(request: Request) {
  const t = errorTranslator(request);
  const denied = (await requireOwner(request)) ?? pocketBaseNotReady(request);
  if (denied) return denied;

  const search = new URL(request.url).searchParams;
  const type = search.get("type") ?? "";
  if (!(TYPES as readonly string[]).includes(type)) return errorResponse(t("ownerInvalidData"), 400);

  try {
    let table;
    if (type === "activity") {
      const businessId = (search.get("business") ?? "").trim();
      const member = (search.get("member") ?? "").trim();
      const action = (search.get("action") ?? "").trim();
      const from = parseDateParam(search.get("from"), false);
      const to = parseDateParam(search.get("to"), true);
      if (!isValidRecordId(businessId) || (member && !isValidRecordId(member)) || (action && !isTeamAction(action))) return errorResponse(t("ownerInvalidData"), 400);
      if (from === undefined || to === undefined || (from && to && from > to)) return errorResponse(t("ownerInvalidData"), 400);
      table = await activityCsvTable({ businessId, member, action, from, to });
      if (!table) return errorResponse(t("generic"), 404);
    } else {
      const range = Number.parseInt(search.get("range") ?? "30", 10);
      if (!isTeamRange(range)) return errorResponse(t("ownerInvalidData"), 400);
      const overview = await loadTeamsOverview(range);
      table = type === "sellers" ? sellersCsvTable(overview) : businessesCsvTable(overview);
    }
    if (search.get("format") === "xlsx") {
      return new NextResponse(new Uint8Array(await buildTableXlsx(table, type)), {
        headers: { "Content-Type": XLSX_CONTENT_TYPE, "Content-Disposition": `attachment; filename="leadta-teams-${type}.xlsx"`, "Cache-Control": "no-store" },
      });
    }
    return new NextResponse(tableToCsv(table), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leadta-teams-${type}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Owner teams export failed:", error instanceof Error ? error.name : "unknown");
    return errorResponse(t("generic"), 502);
  }
}
