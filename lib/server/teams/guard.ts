import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { can, requirePermission, resolveAccess, scopeForBusiness, type Access, type Permission } from "@/lib/server/teams/access";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

// Guardas de permisos para las rutas: devuelven el scope / acceso o el código HTTP a responder ({ error: code }).

export type Denied = { ok: false; status: 403 | 404 | 409; code: "forbidden" | "not_found" | "no_active_business" };
export type ScopeGrant = { ok: true; scope: BusinessScope & { actorId: string; ownerUserId: string; businessId: string } };
export type AccessGrant = { ok: true; access: Access; scope: BusinessScope };

const denied = (status: Denied["status"], code: Denied["code"]): Denied => ({ ok: false, status, code });

/** Negocio activo del usuario con el permiso pedido (sin permiso = solo hace falta tener negocio activo). 409 sin activo, 403 sin permiso. */
export async function guardActive(actorId: string, permission?: Permission): Promise<ScopeGrant | Denied> {
  const scope = await resolveBusinessScope(actorId);
  if (!scope.businessId) return denied(409, "no_active_business");
  if (permission && !can(scope.role ?? "owner", permission)) return denied(403, "forbidden");
  return { ok: true, scope: { ...scope, actorId: scope.actorId ?? actorId, ownerUserId: scope.ownerUserId ?? scope.userId } };
}

/** Un negocio concreto (id ya validado por la ruta): 404 sin acceso, 403 si el rol no tiene el permiso. */
export async function guardBusiness(actorId: string, businessId: string, permission?: Permission): Promise<AccessGrant | Denied> {
  const access = await resolveAccess(actorId, businessId);
  if (!access) return denied(404, "not_found");
  if (permission && !can(access.role, permission)) return denied(403, "forbidden");
  const scope = await scopeForBusiness(actorId, businessId);
  return { ok: true, access, scope: scope ?? { userId: access.ownerUserId, businessId } };
}

/** Facturación: solo el dueño. Con un negocio ajeno activo (admin / vendedor) se rechaza; sin negocio activo no hay equipo de por medio. */
export async function billingAllowed(actor: { id: string; kind?: string }): Promise<boolean> {
  // Una cuenta creada por invitación (kind member) nunca factura, ni siquiera sin negocio activo.
  if (actor.kind === "member") return false;
  const scope = await resolveBusinessScope(actor.id);
  return !scope.businessId || can(scope.role ?? "owner", "billing");
}

export { requirePermission };
