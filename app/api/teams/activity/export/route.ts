import { connection, NextResponse } from "next/server";
import { exportActivity } from "@/lib/server/teams/activity-query";
import { activityCsv, activityTable, parseActivityFilters } from "@/lib/server/teams/activity-summary";
import { json, withTeamManager } from "@/app/api/teams/_shared";
import { buildTableXlsx, XLSX_CONTENT_TYPE } from "@/lib/server/table-xlsx";
import { rateLimited } from "@/lib/server/rate-limit";

// GET /api/teams/activity/export?member=&action=&from=&to=[&format=xlsx] → CSV (o XLSX con format=xlsx) (owner y admin; hasta 5000 filas, más recientes primero). `page` se ignora.
const EXPORT_RATE = { max: 10, windowMs: 60_000 } as const;

export async function GET(request: Request) {
  await connection();
  return withTeamManager(request, "team activity export", async (user, scope) => {
    if (rateLimited(`team-activity-export:${user.id}`, EXPORT_RATE.max, EXPORT_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    const params = new URL(request.url).searchParams;
    const filters = parseActivityFilters(params);
    if (!filters) return json({ error: "invalid_input" }, 400);
    const items = await exportActivity(scope, filters);
    const baseName = `team-activity-${filters.from.slice(0, 10)}_${filters.to.slice(0, 10)}`;
    if (params.get("format") === "xlsx") {
      return new NextResponse(new Uint8Array(await buildTableXlsx(activityTable(items), "Activity")), {
        headers: { "Content-Type": XLSX_CONTENT_TYPE, "Content-Disposition": `attachment; filename="${baseName}.xlsx"`, "Cache-Control": "private, no-store" },
      });
    }
    return new NextResponse(activityCsv(items), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
