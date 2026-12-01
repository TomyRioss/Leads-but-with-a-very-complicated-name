// Alcance de Lead Suite: cada dato pertenece a un negocio del usuario. Funciones puras (el selfcheck las corre con node plano).
// BusinessScope: usuario + negocio activo ya verificado (resolveBusinessScope). Las listas y métricas exigen scope.
// Owner: las operaciones por id (un lead, un contacto) aceptan también solo el userId: el lead ya fija su propio negocio.

export type BusinessScope = { userId: string; businessId: string };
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
  return {
    lead: `batch.user = ${user} && batch.business = ${business}`,
    batch: `user = ${user} && business = ${business}`,
    contact: `user = ${user} && business = ${business}`,
  };
}

/** Mismo usuario sin filtro de negocio: lo que se usa mientras la migración de negocios no está aplicada. */
export const userOnlyFilters = (owner: Owner): ScopeFilters => scopeFilters(ownerUserId(owner));

/** Clave de caché / dedupe por usuario y negocio. */
export const scopeKey = (scope: BusinessScope) => `${scope.userId}:${scope.businessId || "none"}`;
