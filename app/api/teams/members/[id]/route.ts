import { parseMemberPatch, removeMember, updateMember } from "@/lib/server/teams/service";
import { json, withTeamManager, writeLimited } from "@/app/api/teams/_shared";
import { readJson } from "@/lib/server/workspace/http";

// Miembros del negocio activo (owner y admin). `id` = id de la fila de miembro (members[i].id de GET /api/teams).
//   PATCH  {role?:"admin"|"seller", monthlyCap?:entero>=0 (0 = sin tope)} → 200 {ok:true} | 400 invalid_input | 403 forbidden (vendedor, o se intenta tocar al owner) | 404 not_found (también si el miembro ya fue quitado)
//   DELETE → 200 {ok:true}: quita del equipo (active=false; el historial queda, pero ya no se lista ni tiene acceso; invitarlo de nuevo reactiva la misma fila)
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return withTeamManager(request, "team member update", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const patch = parseMemberPatch(await readJson(request));
    if (!patch) return json({ error: "invalid_input" }, 400);
    const outcome = await updateMember(scope, id, patch);
    return outcome.ok ? json({ ok: true }) : json({ error: outcome.code }, outcome.status);
  });
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return withTeamManager(request, "team member remove", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    const outcome = await removeMember(scope, id);
    return outcome.ok ? json({ ok: true }) : json({ error: outcome.code }, outcome.status);
  });
}
