import "server-only";
import type { BusinessScope } from "@/lib/business-scope";
import type { Business } from "@/lib/workspace/types";
import { pocketBaseFetch, PocketBaseRequestError } from "@/lib/server/pocketbase";
import { createBusiness, getBusiness, listBusinesses } from "@/lib/server/workspace/repository";
import { isRecordId } from "@/lib/server/workspace/mapping";
import { memberAccess } from "@/lib/server/teams/access";
import { getCommercialProfile } from "@/lib/server/user-profile";
import { profileFromBusiness } from "@/lib/workspace/business-prompt";

// Negocio activo del usuario (users.active_business). Nunca confía en el id guardado sin verificar que el negocio siga siendo del usuario.
const userPath = (userId: string) => `/api/collections/users/records/${encodeURIComponent(userId)}?fields=active_business`;

async function readActiveId(userId: string): Promise<string> {
  const record = await pocketBaseFetch<{ active_business?: unknown }>(userPath(userId));
  return isRecordId(record.active_business) ? record.active_business : "";
}

/** Negocio activo verificado: una lectura de users y un chequeo de propiedad. */
export async function getActiveBusiness(userId: string): Promise<Business | null> {
  const id = await readActiveId(userId);
  return id ? getBusiness(userId, id) : null;
}

/**
 * Alcance de Lead Suite del request: negocio activo del usuario, verificado en UNA lectura (users con expand de active_business)
 * y, solo si el negocio no es suyo, una consulta de membresía. userId = dueño del negocio (de quien cuelgan los datos y quien paga);
 * actorId = el usuario del request; role = su rol en el negocio. businessId = "" si no hay activo, si se borró (inactivo) o si el usuario
 * ya no tiene acceso: nunca se confía en el id guardado ni en uno del cliente.
 */
export async function resolveBusinessScope(userId: string): Promise<BusinessScope> {
  const params = new URLSearchParams({ fields: "active_business,expand.active_business.id,expand.active_business.user,expand.active_business.active", expand: "active_business" });
  const record = await pocketBaseFetch<{ active_business?: unknown; expand?: { active_business?: { id?: unknown; user?: unknown; active?: unknown } } }>(
    `/api/collections/users/records/${encodeURIComponent(userId)}?${params}`,
  );
  const business = record.expand?.active_business;
  const live = isRecordId(record.active_business) && business?.id === record.active_business && business.active !== false;
  const none: BusinessScope = { userId, ownerUserId: userId, actorId: userId, businessId: "", role: "owner" };
  if (!live || !business) return none;
  const businessId = record.active_business as string;
  if (business.user === userId) return { ...none, businessId };
  const access = await memberAccess(userId, { id: businessId, user: business.user });
  if (!access) return none;
  return { userId: access.ownerUserId, ownerUserId: access.ownerUserId, actorId: userId, businessId, role: access.role, monthlyCap: access.monthlyCap };
}

/** Quien paga los recursos del usuario en su negocio activo: el dueño del negocio (él mismo si el negocio es suyo o no hay activo). */
export async function resolvePayerId(userId: string): Promise<string> {
  return (await resolveBusinessScope(userId)).userId;
}

/**
 * Negocio de un listado (campañas, propuestas): `override` (?business=) solo si es un negocio vivo del usuario; sin override, el activo.
 * Devuelve { businessId } ("" = sin negocio activo: el listado va vacío) o { invalid: true } cuando el override no es válido (el endpoint responde 404).
 */
export async function resolveListBusiness(userId: string, override?: string | null): Promise<{ businessId: string } | { invalid: true }> {
  if (override === undefined || override === null) return { businessId: (await resolveBusinessScope(userId)).businessId };
  return (await getBusiness(userId, override)) ? { businessId: override } : { invalid: true };
}

/** Id del negocio activo; "" si no hay, si se borró o si no es del usuario. */
export async function getActiveBusinessId(userId: string): Promise<string> {
  return (await getActiveBusiness(userId))?.id ?? "";
}

/** Dueño (users.id) de un negocio; "" si no existe o fue borrado (inactivo). Los callbacks del worker solo conocen el negocio. */
export async function getBusinessOwnerId(businessId: string): Promise<string> {
  if (!isRecordId(businessId)) return "";
  try {
    const record = await pocketBaseFetch<{ user?: unknown; active?: unknown }>(`/api/collections/businesses/records/${encodeURIComponent(businessId)}?fields=user,active`);
    return isRecordId(record.user) && record.active !== false ? record.user : "";
  } catch (error) {
    // Otros errores se propagan: el caller responde 5xx y el worker reintenta.
    if (error instanceof PocketBaseRequestError && error.status === 404) return "";
    throw error;
  }
}

/** Marca el negocio como activo; false si no es del usuario. */
export async function setActiveBusiness(userId: string, businessId: string): Promise<boolean> {
  if (!(await getBusiness(userId, businessId))) return false;
  await pocketBaseFetch(userPath(userId), { method: "PATCH", body: JSON.stringify({ active_business: businessId }) });
  return true;
}

/** Activa el negocio más reciente del usuario (listBusinesses va por -created) o deja active_business vacío. Devuelve el nuevo id ("" si no hay). */
export async function activateLatestBusiness(userId: string): Promise<string> {
  // listBusinesses ya filtra por user: no hace falta re-chequear la propiedad.
  const id = (await listBusinesses(userId))[0]?.id ?? "";
  await pocketBaseFetch(userPath(userId), { method: "PATCH", body: JSON.stringify({ active_business: id }) });
  return id;
}

/** Deja el negocio como activo solo si el usuario todavía no tiene uno válido. */
export async function ensureActiveBusiness(userId: string, businessId: string): Promise<void> {
  if (await getActiveBusinessId(userId)) return;
  await setActiveBusiness(userId, businessId);
}

/** Servicio que vende el usuario para enfocar análisis: el del negocio activo, o el perfil comercial guardado. "" si falla. */
export async function activeServiceOffering(userId: string, scope?: BusinessScope): Promise<string> {
  // Con scope (equipos) el negocio activo puede ser de otro dueño: se lee con scope.userId, no con el actor.
  const ownerId = scope?.userId ?? userId;
  const [business, saved] = await Promise.all([
    (scope ? (scope.businessId ? getBusiness(ownerId, scope.businessId) : Promise.resolve(null)) : getActiveBusiness(userId)).catch(() => null),
    getCommercialProfile(ownerId).catch(() => ({ serviceOffering: "", commercialSectors: "" })),
  ]);
  return (business ? profileFromBusiness(business, saved) : saved).serviceOffering;
}

const NAME_MAX = 40;
// ponytail: dedupe en memoria por instancia; dos instancias a la vez podrían crear dos negocios (raro: una sola vez por cuenta).
const migrating = new Map<string, Promise<Business[]>>();

/** Nombre corto desde el servicio: hasta la primera coma o punto, cortado en palabra a NAME_MAX. */
export function nameFromOffering(offering: string) {
  const first = offering.split(/[.,;\n]/)[0].trim().replace(/\s+/g, " ");
  if (first.length <= NAME_MAX) return first;
  const cut = first.slice(0, NAME_MAX + 1);
  return cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : NAME_MAX).trim();
}

/**
 * Negocios del usuario. Cuentas viejas sin negocios pero con perfil comercial: una sola vez se crea el negocio
 * desde ese perfil y queda activo, así el selector muestra el negocio con el que ya trabajan.
 */
export async function listBusinessesWithProfile(userId: string): Promise<Business[]> {
  const businesses = await listBusinesses(userId);
  if (businesses.length) return businesses;
  const pending = migrating.get(userId);
  if (pending) return pending;
  const task = (async () => {
    const { serviceOffering } = await getCommercialProfile(userId);
    const name = nameFromOffering(serviceOffering);
    if (!name) return [];
    const business = await createBusiness(userId, { name, summary: serviceOffering });
    await ensureActiveBusiness(userId, business.id).catch(() => {});
    return [business];
  })().finally(() => migrating.delete(userId));
  migrating.set(userId, task);
  return task;
}
