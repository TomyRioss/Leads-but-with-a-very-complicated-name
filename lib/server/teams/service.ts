import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { countActiveMembers, isId } from "@/lib/server/teams/access";
import { revokeInvitesCreatedBy } from "@/lib/server/teams/invites";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { spentThisMonthByUser } from "@/lib/server/teams/spend";
import { getTeamMembersLimit } from "@/lib/server/usage-limits";
import { canGrantRole, canManageTarget, isInviteRole, isTeamRole, normalizeCap, TEAM_MEMBERS_MAX, type InviteRole, type TeamRole } from "@/lib/teams";

// Casos de uso de /api/teams: lectura del equipo del negocio activo y edición de miembros.
// Los permisos (team_manage) se verifican en las rutas; acá se verifica que la fila pertenezca al negocio y las reglas sobre el owner.

const quote = (value: string) => JSON.stringify(value);
const MEMBERS_LIMIT = 200;
const CAP_MAX = 10_000_000;

export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; code: string };
const fail = (status: number, code: string): { ok: false; status: number; code: string } => ({ ok: false, status, code });

export type TeamMember = { id: string; userId: string; name: string; email: string; role: TeamRole; monthlyCap: number; spentThisMonth: number; active: boolean };

type MemberRow = { id: string; business?: string; user?: string; role?: unknown; monthly_cap?: unknown; active?: unknown; expand?: { user?: { id?: string; name?: string; email?: string } } };
type UserRow = { id: string; name?: string; email?: string };

const isNotFound = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;

/** Miembros del negocio (también los quitados, con active = false) con su gasto del mes; el owner va primero. */
export async function listMembers(scope: BusinessScope): Promise<TeamMember[]> {
  const params = new URLSearchParams({
    filter: `business = ${quote(scope.businessId)}`,
    perPage: String(MEMBERS_LIMIT),
    skipTotal: "1",
    sort: "created",
    expand: "user",
    fields: "id,user,role,monthly_cap,active,expand.user.id,expand.user.name,expand.user.email",
  });
  let rows: MemberRow[] = [];
  try {
    rows = (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  const ownerId = scope.userId;
  const members = rows.filter((row) => typeof row.user === "string" && isTeamRole(row.role) && (row.role === "owner") === (row.user === ownerId));
  const hasOwnerRow = members.some((row) => row.user === ownerId);
  let ownerUser: UserRow | null = null;
  if (!hasOwnerRow) ownerUser = await pocketBaseFetch<UserRow>(`/api/collections/users/records/${encodeURIComponent(ownerId)}?fields=id,name,email`).catch((error) => {
    if (isNotFound(error)) return null;
    throw error;
  });
  const spent = await spentThisMonthByUser(scope.businessId, [ownerId, ...members.map((row) => row.user as string)]);
  const toMember = (row: MemberRow): TeamMember => {
    const userId = row.user as string;
    return {
      id: row.id,
      userId,
      name: row.expand?.user?.name ?? "",
      email: row.expand?.user?.email ?? "",
      role: row.role as TeamRole,
      monthlyCap: normalizeCap(row.monthly_cap),
      spentThisMonth: Math.max(0, spent.get(userId) ?? 0),
      active: row.active !== false,
    };
  };
  const list = members.map(toMember);
  if (!hasOwnerRow) {
    // Dueño sin fila owner (negocio anterior al backfill): fila sintética, no editable.
    list.unshift({ id: `owner:${ownerId}`, userId: ownerId, name: ownerUser?.name ?? "", email: ownerUser?.email ?? "", role: "owner", monthlyCap: 0, spentThisMonth: Math.max(0, spent.get(ownerId) ?? 0), active: true });
  } else {
    list.sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"));
  }
  return list;
}

/** Nombre del usuario (para el mail de invitación). */
export async function userName(userId: string): Promise<string> {
  if (!isId(userId)) return "";
  const row = await pocketBaseFetch<UserRow>(`/api/collections/users/records/${encodeURIComponent(userId)}?fields=id,name`).catch(() => null);
  return row?.name ?? "";
}

export type MemberPatch = { role?: InviteRole; monthlyCap?: number; active?: boolean };

/** Body de PATCH → cambios válidos; null si no es objeto, no trae nada o algún valor es inválido. */
export function parseMemberPatch(raw: unknown): MemberPatch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const patch: MemberPatch = {};
  if (body.role !== undefined) {
    if (!isInviteRole(body.role)) return null;
    patch.role = body.role;
  }
  if (body.monthlyCap !== undefined) {
    const cap = body.monthlyCap;
    if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 0 || cap > CAP_MAX) return null;
    patch.monthlyCap = cap;
  }
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") return null;
    patch.active = body.active;
  }
  return Object.keys(patch).length ? patch : null;
}

async function readMember(scope: BusinessScope, id: string): Promise<MemberRow | null> {
  if (!isId(id)) return null;
  try {
    const row = await pocketBaseFetch<MemberRow>(`/api/collections/business_members/records/${encodeURIComponent(id)}?fields=id,business,user,role,monthly_cap,active`);
    return row.business === scope.businessId ? row : null;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Edita rol / tope / activo de un miembro del negocio del scope. Nadie toca al owner. */
export async function updateMember(scope: BusinessScope, id: string, patch: MemberPatch, action: "member_updated" | "member_removed" = "member_updated"): Promise<Outcome<{ id: string }>> {
  if (id.startsWith("owner:")) return fail(403, "forbidden"); // fila sintética del dueño
  const row = await readMember(scope, id);
  if (!row || !isTeamRole(row.role)) return fail(404, "not_found");
  if (row.role === "owner") return fail(403, "forbidden"); // el dueño no se edita ni se desactiva (ni a sí mismo)
  if (row.user !== undefined && row.user === scope.actorId) {
    // Un admin solo puede darse de baja a sí mismo: ni cambia su rol ni su tope (eso es del dueño).
    if (!(patch.active === false && patch.role === undefined && patch.monthlyCap === undefined)) return fail(403, "forbidden");
  } else if (!canManageTarget(scope.role, row.role)) return fail(403, "forbidden");
  // El rol admin solo lo da el dueño.
  if (patch.role !== undefined && !canGrantRole(scope.role, patch.role)) return fail(403, "forbidden");
  const reactivating = patch.active === true && row.active !== true;
  const memberLimit = reactivating ? Math.min(TEAM_MEMBERS_MAX, await getTeamMembersLimit(scope.userId)) : 0;
  if (reactivating && (await countActiveMembers(scope.businessId)) >= memberLimit) return fail(409, "team_full");
  // Quitar o degradar a quien creó links: sus invitaciones vigentes dejan de servir (antes de tocar al miembro: si falla, no se quita).
  if (row.user && (patch.active === false || (patch.role === "seller" && row.role === "admin"))) await revokeInvitesCreatedBy(scope.businessId, row.user);
  const data: Record<string, unknown> = {};
  if (patch.role !== undefined) data.role = patch.role;
  if (patch.monthlyCap !== undefined) data.monthly_cap = patch.monthlyCap;
  if (patch.active !== undefined) data.active = patch.active;
  await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify(data) });
  // Tope atómico: tras reactivar se recuenta; si carreras paralelas lo excedieron, se deshace esta reactivación.
  if (reactivating && (await countActiveMembers(scope.businessId)) > memberLimit) {
    await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ active: false }) });
    return fail(409, "team_full");
  }
  logTeamActivity(scope, action, {
    targetType: "member",
    targetId: row.user ?? "",
    meta: { ...(patch.role !== undefined ? { role: patch.role } : {}), ...(patch.monthlyCap !== undefined ? { monthlyCap: patch.monthlyCap } : {}), ...(patch.active !== undefined ? { active: patch.active } : {}) },
  });
  return { ok: true, value: { id: row.id } };
}

/** Quita del equipo (active = false): la fila y su historial quedan. */
export const removeMember = (scope: BusinessScope, id: string) => updateMember(scope, id, { active: false }, "member_removed");
