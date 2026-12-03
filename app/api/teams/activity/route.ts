import { connection } from "next/server";
import { listActivity, summarizeActivity } from "@/lib/server/teams/activity-query";
import { parseActivityFilters } from "@/lib/server/teams/activity-summary";
import { json, withTeamManager } from "@/app/api/teams/_shared";

// GET /api/teams/activity?member=<userId>&action=<a>&from=<iso>&to=<iso>&page=<n> (owner y admin del negocio activo; vendedor 403; sin sesión 401)
//   → { items:[{id, actor:{id,name,email,role}, action, targetType, targetId, credits, meta, created}], page, totalPages,
//       summary:{ byMember:[{userId,name,email,role,credits,searches,leads,messages,lastActiveAt}] } }
// 50 por página, rango por defecto de los últimos 30 días (máximo 366). El resumen cubre a todo el equipo en el rango (sin los filtros member/action).
export async function GET(request: Request) {
  await connection();
  return withTeamManager(request, "team activity", async (_user, scope) => {
    const filters = parseActivityFilters(new URL(request.url).searchParams);
    if (!filters) return json({ error: "invalid_input" }, 400);
    const [list, byMember] = await Promise.all([listActivity(scope, filters), summarizeActivity(scope, filters)]);
    return json({ ...list, summary: { byMember } });
  });
}
