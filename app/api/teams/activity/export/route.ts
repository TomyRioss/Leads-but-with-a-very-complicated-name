import { connection, NextResponse } from "next/server";
import { exportActivity } from "@/lib/server/teams/activity-query";
import { activityCsv, parseActivityFilters } from "@/lib/server/teams/activity-summary";
import { json, withTeamManager } from "@/app/api/teams/_shared";
import { rateLimited } from "@/lib/server/rate-limit";

// GET /api/teams/activity/export?member=&action=&from=&to= → CSV (owner y admin; hasta 5000 filas, más recientes primero). `page` se ignora.
const EXPORT_RATE = { max: 10, windowMs: 60_000 } as const;

export async function GET(request: Request) {
  await connection();
  return withTeamManager(request, "team activity export", async (user, scope) => {
    if (rateLimited(`team-activity-export:${user.id}`, EXPORT_RATE.max, EXPORT_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    const filters = parseActivityFilters(new URL(request.url).searchParams);
    if (!filters) return json({ error: "invalid_input" }, 400);
    const items = await exportActivity(scope, filters);
    return new NextResponse(activityCsv(items), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="team-activity-${filters.from.slice(0, 10)}_${filters.to.slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
