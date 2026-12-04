import { connection } from "next/server";
import { loadTeamMetrics } from "@/lib/server/teams/metrics-query";
import { rateLimited } from "@/lib/server/rate-limit";
import { parseMetricsParams } from "@/lib/teams-metrics";
import { json, withTeamManager } from "@/app/api/teams/_shared";

// GET /api/teams/metrics?days=7|30|90&member=<userId> (owner y admin del negocio activo; vendedor 403; sin sesión 401)
//   → { range, from, to, generatedAt, truncated, unavailable[],
//       team:{leads,batches,activity,searches,notes,calls,whatsapp,emails,scheduled,statusChanges,answered,progress,stageEntries,statuses,funnel[],firstContactHours,replyHours},
//       members:[{userId,name,email,role, ...mismas métricas}], series:[{day,leads,activity,answered,progress,messages}],
//       rankings:{leads|activity|answered|progress:[{position,userId,name,value}]} (top 5) }
// Por defecto 30 días. `member` filtra en la consulta (equipo = ese miembro).
const METRICS_RATE = { max: 30, windowMs: 60_000 } as const;

export async function GET(request: Request) {
  await connection();
  return withTeamManager(request, "team metrics", async (user, scope) => {
    if (rateLimited(`team-metrics:${user.id}`, METRICS_RATE.max, METRICS_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
    const params = parseMetricsParams(new URL(request.url).searchParams);
    if (!params) return json({ error: "invalid_input" }, 400);
    return json(await loadTeamMetrics(scope, params));
  });
}
