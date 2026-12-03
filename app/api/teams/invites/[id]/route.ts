import { logTeamActivity } from "@/lib/server/teams/activity";
import { revokeInvite } from "@/lib/server/teams/invites";
import { json, withTeamManager, writeLimited } from "@/app/api/teams/_shared";

// DELETE /api/teams/invites/<id> → 200 {ok:true} | 404 not_found (no existe o es de otro negocio) | 403 forbidden
type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return withTeamManager(request, "team invite revoke", async (user, scope) => {
    if (writeLimited(user.id)) return json({ error: "rate_limited" }, 429);
    if (!(await revokeInvite(scope.businessId, id))) return json({ error: "not_found" }, 404);
    logTeamActivity(scope, "invite_revoked", { targetType: "invite", targetId: id });
    return json({ ok: true });
  });
}
