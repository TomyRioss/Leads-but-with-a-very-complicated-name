import { connection } from "next/server";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { listPendingInvites } from "@/lib/server/teams/invites";
import { withLastActive } from "@/lib/server/teams/last-active";
import { listMembers } from "@/lib/server/teams/service";
import { json, withTeamManager } from "@/app/api/teams/_shared";

// Equipo del negocio activo (owner y admin; vendedor 403 forbidden; sin sesión 401).
//   GET /api/teams → { business:{id,name}, role, actorId (quien consulta), members:[{id,userId,name,email,role,monthlyCap,spentThisMonth,active,lastActiveAt?}], invites:[{id,kind,role,email,expiresAt,uses}] }
// lastActiveAt (ISO, últimos 90 días) falta si el miembro no tuvo actividad.
// Las invitaciones tipo link no traen `url`: el token en claro no se guarda (solo su sha256); la url se devuelve una única vez al crearla.
export async function GET(request: Request) {
  await connection();
  return withTeamManager(request, "team list", async (_user, scope) => {
    const [business, members, invites] = await Promise.all([
      pocketBaseFetch<{ id: string; name?: string }>(`/api/collections/businesses/records/${encodeURIComponent(scope.businessId)}?fields=id,name`),
      listMembers(scope).then((list) => withLastActive(scope.businessId, list)),
      listPendingInvites(scope.businessId),
    ]);
    return json({ business: { id: business.id, name: business.name ?? "" }, role: scope.role ?? "owner", actorId: scope.actorId ?? scope.userId, members, invites });
  });
}
