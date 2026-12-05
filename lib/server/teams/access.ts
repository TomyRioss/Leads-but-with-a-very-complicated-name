import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { can, canManageTarget, isTeamRole, normalizeCap, type Permission, type TeamRole } from "@/lib/teams";

export { can, canManageTarget };
export type { Permission, TeamRole };

// Acceso de un usuario a un negocio: dueño (businesses.user) o miembro activo (business_members). Es la única fuente de verdad de roles.

export type Access = { role: TeamRole; ownerUserId: string; businessId: string; monthlyCap: number };
export type Membership = { businessId: string; businessName: string; role: TeamRole; ownerUserId: string };

const RECORD_ID = /^[a-zA-Z0-9]{1,30}$/;
export const isId = (value: unknown): value is string => typeof value === "string" && RECORD_ID.test(value);
const quote = (value: string) => JSON.stringify(value);

type BusinessHead = { id: string; user?: unknown; active?: unknown; name?: unknown };
type MemberRow = { id: string; business?: string; user?: string; role?: unknown; monthly_cap?: unknown; active?: unknown };

const isNotFound = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;

async function readBusiness(businessId: string): Promise<BusinessHead | null> {
  try {
    return await pocketBaseFetch<BusinessHead>(`/api/collections/businesses/records/${encodeURIComponent(businessId)}?fields=id,user,active,name`);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Membresía activa de un usuario en un negocio (sin mirar al dueño); null si no hay o falta la colección (migración sin aplicar). */
export async function findMembership(userId: string, businessId: string): Promise<MemberRow | null> {
  if (!isId(userId) || !isId(businessId)) return null;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && user = ${quote(userId)} && active = true`, perPage: "1", skipTotal: "1" });
  try {
    const list = await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`);
    return list.items[0] ?? null;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Fila de membresía del usuario en el negocio, activa o no (para distinguir a quien fue quitado). null si no hay. */
export async function findMemberRow(userId: string, businessId: string): Promise<MemberRow | null> {
  if (!isId(userId) || !isId(businessId)) return null;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && user = ${quote(userId)}`, perPage: "1", skipTotal: "1", fields: "id,role,active" });
  try {
    return (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items[0] ?? null;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Miembros activos del negocio sin contar al dueño (para el tope del equipo). */
export async function countActiveMembers(businessId: string): Promise<number> {
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && active = true && role != "owner"`, perPage: "1", fields: "id" });
  try {
    const list = await pocketBaseFetch<{ totalItems?: number }>(`/api/collections/business_members/records?${params}`);
    return typeof list.totalItems === "number" && list.totalItems > 0 ? list.totalItems : 0;
  } catch (error) {
    if (isNotFound(error)) return 0;
    throw error;
  }
}

/** Acceso por membresía a un negocio ya leído (vivo). El dueño real no pasa por acá. */
export async function memberAccess(userId: string, business: { id: string; user?: unknown }): Promise<Access | null> {
  if (typeof business.user !== "string" || !business.user) return null;
  const member = await findMembership(userId, business.id);
  // Una fila "owner" solo vale para business.user: cualquier otra se ignora.
  if (!member || !isTeamRole(member.role) || member.role === "owner") return null;
  return { role: member.role, ownerUserId: business.user, businessId: business.id, monthlyCap: normalizeCap(member.monthly_cap) };
}

/** Rol del usuario en el negocio, el dueño que paga y su tope mensual. null = sin acceso (negocio borrado, ajeno o inexistente). */
export async function resolveAccess(userId: string, businessId: string): Promise<Access | null> {
  if (!isId(userId) || !isId(businessId)) return null;
  const business = await readBusiness(businessId);
  if (!business || business.active === false) return null;
  if (business.user === userId) return { role: "owner", ownerUserId: userId, businessId, monthlyCap: 0 };
  return memberAccess(userId, business);
}

/** Verifica el permiso sobre un negocio: el acceso si el rol lo tiene, null si no hay acceso o el rol no alcanza. */
export async function requirePermission(userId: string, businessId: string, permission: Permission): Promise<Access | null> {
  const access = await resolveAccess(userId, businessId);
  return access && can(access.role, permission) ? access : null;
}

/** Membresías activas del usuario en negocios vivos (incluye las filas owner de sus propios negocios). */
export async function listMemberships(userId: string): Promise<Membership[]> {
  if (!isId(userId)) return [];
  const params = new URLSearchParams({
    filter: `user = ${quote(userId)} && active = true`,
    perPage: "50",
    skipTotal: "1",
    expand: "business",
    fields: "role,business,expand.business.id,expand.business.name,expand.business.user,expand.business.active",
  });
  let list: { items: (MemberRow & { expand?: { business?: BusinessHead } })[] };
  try {
    list = await pocketBaseFetch(`/api/collections/business_members/records?${params}`);
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const memberships: Membership[] = [];
  for (const row of list.items) {
    const business = row.expand?.business;
    if (!business || business.active === false || typeof business.user !== "string" || !isTeamRole(row.role)) continue;
    const ownsIt = business.user === userId;
    // Owner solo para el dueño real; una fila owner ajena se ignora.
    if ((row.role === "owner") !== ownsIt) continue;
    memberships.push({ businessId: business.id, businessName: typeof business.name === "string" ? business.name : "", role: row.role, ownerUserId: business.user });
  }
  return memberships;
}

/** Alta o reactivación de la membresía (índice único business+user). Devuelve false si el usuario ya es el dueño. */
export async function addMember(businessId: string, userId: string, role: Exclude<TeamRole, "owner">): Promise<boolean> {
  const business = await readBusiness(businessId);
  if (!business || business.active === false || business.user === userId) return false;
  const params = new URLSearchParams({ filter: `business = ${quote(businessId)} && user = ${quote(userId)}`, perPage: "1", skipTotal: "1", fields: "id,role,active" });
  const existing = (await pocketBaseFetch<{ items: MemberRow[] }>(`/api/collections/business_members/records?${params}`)).items[0];
  if (existing) {
    // Ya era miembro activo: no se pisa su rol ni su tope (aceptar un link de nuevo no degrada ni asciende).
    if (existing.active === true) return true;
    await pocketBaseFetch(`/api/collections/business_members/records/${existing.id}`, { method: "PATCH", body: JSON.stringify({ role, active: true }) });
    return true;
  }
  await pocketBaseFetch("/api/collections/business_members/records", { method: "POST", body: JSON.stringify({ business: businessId, user: userId, role, monthly_cap: 0, active: true }) });
  return true;
}

/** Deshace un alta recién hecha (carrera contra el tope del equipo): borra la fila del miembro no-owner. */
export async function removeNewMember(businessId: string, userId: string): Promise<void> {
  const row = await findMemberRow(userId, businessId);
  if (!row || row.role === "owner") return;
  await pocketBaseFetch(`/api/collections/business_members/records/${encodeURIComponent(row.id)}`, { method: "DELETE" });
}

/** Fila owner de un negocio nuevo (best-effort: resolveAccess no depende de ella). */
export async function ensureOwnerMembership(businessId: string, userId: string): Promise<void> {
  try {
    await pocketBaseFetch("/api/collections/business_members/records", { method: "POST", body: JSON.stringify({ business: businessId, user: userId, role: "owner", monthly_cap: 0, active: true }) });
  } catch (error) {
    // 400 = ya existe (índice único); 404 = migración sin aplicar. Ninguno rompe la creación del negocio.
    if (!(error instanceof PocketBaseRequestError) || ![400, 404].includes(error.status)) throw error;
  }
}

/** Scope (BusinessScope) del usuario sobre un negocio concreto: userId = dueño que paga, actorId = el usuario, role y tope. null sin acceso. */
export async function scopeForBusiness(actorId: string, businessId: string): Promise<BusinessScope | null> {
  const access = await resolveAccess(actorId, businessId);
  return access ? { userId: access.ownerUserId, ownerUserId: access.ownerUserId, actorId, businessId, role: access.role, monthlyCap: access.monthlyCap } : null;
}
