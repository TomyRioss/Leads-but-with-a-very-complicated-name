// Alcance de Lead Suite: cada dato pertenece a un negocio del usuario. Funciones puras (el selfcheck las corre con node plano).
// BusinessScope: usuario + negocio activo ya verificado (resolveBusinessScope). Las listas y métricas exigen scope.
// Owner: las operaciones por id (un lead, un contacto) aceptan también solo el userId: el lead ya fija su propio negocio.

import type { TeamRole } from "./teams";

// Mismo criterio que can(role, "leads_all") de lib/teams.ts (el selfcheck los compara): solo el vendedor queda limitado a sus lotes.
const seesAllLeads = (role: TeamRole) => role !== "seller";

// userId = dueño del negocio (quien paga y de quien cuelgan los datos); actorId = quien hace el request. Para el dueño son el mismo.
// ownerUserId / actorId / role / monthlyCap los completa resolveBusinessScope; los scopes armados a mano ({ userId, businessId }) son de dueño.
export type BusinessScope = { userId: string; businessId: string; ownerUserId?: string; actorId?: string; role?: TeamRole; monthlyCap?: number };
export type Owner = string | BusinessScope;

const quote = (value: string) => JSON.stringify(value);

export const ownerUserId = (owner: Owner) => (typeof owner === "string" ? owner : owner.userId);
/** Negocio del scope; undefined cuando el owner es solo el userId (sin filtro de negocio). */
export const ownerBusinessId = (owner: Owner) => (typeof owner === "string" ? undefined : owner.businessId);

/** Filtros PocketBase de pertenencia por colección. Scope con negocio "" = lo que todavía no tiene negocio (nunca todo el usuario). */
export type ScopeFilters = { lead: string; batch: string; contact: string };

export function scopeFilters(owner: Owner): ScopeFilters {
  const user = quote(ownerUserId(owner));
  const businessId = ownerBusinessId(owner);
  if (businessId === undefined) return { lead: `batch.user = ${user}`, batch: `user = ${user}`, contact: `user = ${user}` };
  const business = quote(businessId);
  const scope = typeof owner === "string" ? null : owner;
  // Miembro del equipo (admin / seller): se filtra por negocio, no por usuario.
  if (scope?.role && scope.role !== "owner") {
    const base = { lead: `batch.business = ${business}`, batch: `business = ${business}`, contact: `business = ${business}` };
    if (seesAllLeads(scope.role) || !scope.actorId) return base;
    // Sin leads_all (seller): solo los lotes que creó y lo que cuelga de ellos.
    const actor = quote(scope.actorId);
    return {
      lead: `${base.lead} && batch.created_by = ${actor}`,
      batch: `${base.batch} && created_by = ${actor}`,
      contact: `${base.contact} && lead.batch.created_by = ${actor}`,
    };
  }
  return {
    lead: `batch.user = ${user} && batch.business = ${business}`,
    batch: `user = ${user} && business = ${business}`,
    contact: `user = ${user} && business = ${business}`,
  };
}

/** Mismo usuario sin filtro de negocio: lo que se usa mientras la migración de negocios no está aplicada. */
export const userOnlyFilters = (owner: Owner): ScopeFilters => scopeFilters(ownerUserId(owner));

/** Clave de caché / dedupe por usuario y negocio. */
export const scopeKey = (scope: BusinessScope) => `${scope.userId}:${scope.businessId || "none"}${scope.role && scope.role !== "owner" && !seesAllLeads(scope.role) ? `:${scope.actorId ?? ""}` : ""}`;

/** Quien hizo el request: el miembro del equipo, o el dueño cuando no hay actor aparte. */
export const scopeActorId = (scope: BusinessScope) => scope.actorId ?? scope.userId;
