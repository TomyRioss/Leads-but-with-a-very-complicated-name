import "server-only";
import { randomBytes } from "node:crypto";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { isId } from "@/lib/server/teams/access";
import { getWhatsAppSession, isWhatsAppConnected, type WhatsAppSessionRef } from "@/lib/server/whatsapp";
import {
  LEGACY_NUMBER_ID, MAX_BUSINESS_NUMBERS, MAX_PERSONAL_NUMBERS, availableNumbers, isNumberKind, orderCandidates, sessionIdForNew,
  type NumberViewer, type WhatsAppNumber, type WhatsAppNumberKind, type WhatsAppNumberStatus,
} from "@/lib/whatsapp-numbers";

// Persistencia y resolución de los números de WhatsApp (colecciones whatsapp_numbers y whatsapp_number_defaults, migración 1798800000).
// Cada número es una sesión del worker con su propio id (session_id). La sesión histórica del negocio es businessId y la propia de un vendedor es
// su userId: esas filas conservan la clave, así lo ya vinculado sigue funcionando sin re-vincular. Sin la migración (404) todo cae al
// comportamiento anterior: un número de negocio virtual con sesión businessId.

const NUMBERS = "/api/collections/whatsapp_numbers/records";
const DEFAULTS = "/api/collections/whatsapp_number_defaults/records";
const FIELDS = "id,business_id,owner_user_id,kind,phone,label,session_id,status";
const quote = (value: string) => JSON.stringify(value);
const isMissing = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 404;
const isConflict = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 400;

const STATUSES: readonly WhatsAppNumberStatus[] = ["disconnected", "connecting", "qr", "connected"];
type Row = { id: string; business_id?: string; owner_user_id?: string; kind?: unknown; phone?: string; label?: string; session_id?: string; status?: unknown };

function toNumber(row: Row): WhatsAppNumber | null {
  if (!isId(row.id) || !isId(row.session_id) || !isId(row.business_id) || !isNumberKind(row.kind)) return null;
  return {
    id: row.id, businessId: row.business_id, ownerUserId: typeof row.owner_user_id === "string" ? row.owner_user_id : "", kind: row.kind,
    phone: typeof row.phone === "string" ? row.phone.replace(/\D/g, "") : "", label: typeof row.label === "string" ? row.label : "", sessionId: row.session_id,
    status: STATUSES.includes(row.status as WhatsAppNumberStatus) ? (row.status as WhatsAppNumberStatus) : undefined,
  };
}

const virtualBusinessNumber = (businessId: string): WhatsAppNumber => ({ id: LEGACY_NUMBER_ID, businessId, ownerUserId: "", kind: "business", phone: "", label: "", sessionId: businessId });

export const isLegacyNumber = (number: WhatsAppNumber) => number.id === LEGACY_NUMBER_ID;

export type NumbersSnapshot = { rows: WhatsAppNumber[]; /** false = la migración no está aplicada: solo existe el número histórico y no se puede agregar ni cambiar nada. */ persisted: boolean };

/** Números del negocio + los personales del usuario. Un negocio sin fila de número recibe el virtual (sesión histórica = businessId). */
export async function loadNumbers(userId: string, businessId: string): Promise<NumbersSnapshot> {
  if (!isId(userId) || !isId(businessId)) return { rows: [], persisted: false };
  const filter = `(business_id = ${quote(businessId)} && kind = "business") || (owner_user_id = ${quote(userId)} && kind = "personal")`;
  const params = new URLSearchParams({ filter, perPage: "50", skipTotal: "1", sort: "created,id", fields: FIELDS });
  try {
    const list = await pocketBaseFetch<{ items: Row[] }>(`${NUMBERS}?${params}`);
    const rows = list.items.flatMap((row) => toNumber(row) ?? []);
    if (!rows.some((row) => row.kind === "business" && row.businessId === businessId)) rows.unshift(virtualBusinessNumber(businessId));
    return { rows, persisted: true };
  } catch (error) {
    if (isMissing(error)) return { rows: [virtualBusinessNumber(businessId)], persisted: false };
    throw error;
  }
}

/** Fila real de un número (por id de registro). null = no existe o la migración no está aplicada. */
export async function getNumber(id: string): Promise<WhatsAppNumber | null> {
  if (!isId(id)) return null;
  try {
    return toNumber(await pocketBaseFetch<Row>(`${NUMBERS}/${encodeURIComponent(id)}?fields=${FIELDS}`));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Número que usa esta sesión del worker (para los callbacks). null = ninguno (sesión histórica sin fila o migración sin aplicar). */
export async function findNumberBySession(sessionId: string): Promise<WhatsAppNumber | null> {
  if (!isId(sessionId)) return null;
  const params = new URLSearchParams({ filter: `session_id = ${quote(sessionId)}`, perPage: "1", skipTotal: "1", fields: FIELDS });
  try {
    const list = await pocketBaseFetch<{ items: Row[] }>(`${NUMBERS}?${params}`);
    return list.items[0] ? toNumber(list.items[0]) : null;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export type CreateResult = { ok: true; number: WhatsAppNumber } | { ok: false; code: "limit_reached" | "unavailable" };

/** Crea el número: la primera fila de cada tipo conserva la sesión histórica (businessId / userId), las siguientes usan un id nuevo. El caller valida permisos. */
export async function createNumber(input: { kind: WhatsAppNumberKind; businessId: string; userId: string; label?: string }): Promise<CreateResult> {
  const snapshot = await loadNumbers(input.userId, input.businessId);
  if (!snapshot.persisted) return { ok: false, code: "unavailable" };
  const real = snapshot.rows.filter((row) => !isLegacyNumber(row));
  const own = real.filter((row) => (input.kind === "business" ? row.kind === "business" : row.kind === "personal"));
  if (own.length >= (input.kind === "business" ? MAX_BUSINESS_NUMBERS : MAX_PERSONAL_NUMBERS)) return { ok: false, code: "limit_reached" };
  const legacyKey = input.kind === "business" ? input.businessId : input.userId;
  // Si otra fila usa la clave histórica, el índice único lo rechaza (400) y se reintenta con un id nuevo.
  const taken = new Set(real.map((row) => row.sessionId));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const sessionId = sessionIdForNew(legacyKey, taken, randomBytes(15));
    try {
      const created = await pocketBaseFetch<Row>(NUMBERS, {
        method: "POST",
        body: JSON.stringify({
          business_id: input.businessId, owner_user_id: input.kind === "personal" ? input.userId : "", kind: input.kind,
          phone: "", label: (input.label ?? "").slice(0, 60), session_id: sessionId, status: "disconnected",
        }),
      });
      const number = toNumber(created);
      return number ? { ok: true, number } : { ok: false, code: "unavailable" };
    } catch (error) {
      if (!isConflict(error)) throw error;
      taken.add(sessionId); // índice único: la clave ya existe
    }
  }
  return { ok: false, code: "unavailable" };
}

/** Borra la fila y los predeterminados que la apuntan. La sesión del worker la cierra el caller. */
export async function deleteNumber(id: string): Promise<void> {
  if (!isId(id)) return;
  await pocketBaseFetch(`${NUMBERS}/${encodeURIComponent(id)}`, { method: "DELETE" });
  try {
    const params = new URLSearchParams({ filter: `number_id = ${quote(id)}`, perPage: "50", skipTotal: "1", fields: "id" });
    const list = await pocketBaseFetch<{ items: { id: string }[] }>(`${DEFAULTS}?${params}`);
    await Promise.all(list.items.map((item) => pocketBaseFetch(`${DEFAULTS}/${encodeURIComponent(item.id)}`, { method: "DELETE" })));
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

/** Último estado/teléfono visto (informativo): se guarda solo si cambió. Nunca rompe la respuesta. */
export async function recordNumberState(number: WhatsAppNumber, status: WhatsAppNumberStatus, phone: string | null): Promise<void> {
  if (isLegacyNumber(number)) return;
  const digits = phone ? phone.replace(/\D/g, "") : "";
  const patch: Record<string, string> = {};
  if (number.status !== status) patch.status = status;
  if (digits && digits !== number.phone) patch.phone = digits;
  if (!Object.keys(patch).length) return;
  await pocketBaseFetch(`${NUMBERS}/${encodeURIComponent(number.id)}`, { method: "PATCH", body: JSON.stringify(patch) }).catch(() => undefined);
}

// ---------- Predeterminado por usuario y negocio ----------

/** Id del número predeterminado del usuario en el negocio ("" = ninguno). */
export async function readDefaultNumberId(userId: string, businessId: string): Promise<string> {
  if (!isId(userId) || !isId(businessId)) return "";
  const params = new URLSearchParams({ filter: `user_id = ${quote(userId)} && business_id = ${quote(businessId)}`, perPage: "1", skipTotal: "1", fields: "id,number_id" });
  try {
    const list = await pocketBaseFetch<{ items: { id: string; number_id?: string }[] }>(`${DEFAULTS}?${params}`);
    return list.items[0]?.number_id ?? "";
  } catch (error) {
    if (isMissing(error)) return "";
    throw error;
  }
}

/** Marca `numberId` como el predeterminado de `userId` en `businessId` (uno solo por usuario y negocio). El caller verifica que el número le esté disponible. */
export async function writeDefaultNumberId(userId: string, businessId: string, numberId: string): Promise<void> {
  const params = new URLSearchParams({ filter: `user_id = ${quote(userId)} && business_id = ${quote(businessId)}`, perPage: "1", skipTotal: "1", fields: "id" });
  const list = await pocketBaseFetch<{ items: { id: string }[] }>(`${DEFAULTS}?${params}`);
  const current = list.items[0];
  const body = JSON.stringify({ user_id: userId, business_id: businessId, number_id: numberId });
  if (current) await pocketBaseFetch(`${DEFAULTS}/${encodeURIComponent(current.id)}`, { method: "PATCH", body });
  else await pocketBaseFetch(DEFAULTS, { method: "POST", body });
}

// ---------- Resolución de envío ----------

export const sessionRefOf = (number: WhatsAppNumber, payerId: string): WhatsAppSessionRef => ({ sessionId: number.sessionId, payerId });

export type SendNumberContext = {
  actorId: string;
  ownerId: string;
  businessId: string;
  viewer: NumberViewer;
  legacySelection: "own" | "business" | null;
  /** Número elegido para este envío (selector), si lo hay. */
  numberId?: string | null;
};

/**
 * Número con el que `actorId` envía ahora, con su sesión conectada; null = ninguno usable. "legacy" = la migración no está aplicada:
 * el caller usa la regla anterior. Se prueban los candidatos en orden y el primero conectado gana, salvo que haya uno elegido (explícito
 * o predeterminado): entonces solo ese. Nunca devuelve un personal ajeno ni uno de negocio que el rol no pueda usar.
 */
export async function pickSendNumber(ctx: SendNumberContext): Promise<{ number: WhatsAppNumber; ref: WhatsAppSessionRef } | null | "legacy"> {
  const snapshot = await loadNumbers(ctx.actorId, ctx.businessId);
  if (!snapshot.persisted) return "legacy";
  const available = availableNumbers(snapshot.rows, ctx.viewer, ctx.businessId);
  const defaultId = ctx.numberId ? "" : await readDefaultNumberId(ctx.actorId, ctx.businessId);
  const { candidates } = orderCandidates(available, { viewer: ctx.viewer, preferredId: ctx.numberId ?? null, defaultId, legacySelection: defaultId ? null : ctx.legacySelection });
  for (const number of candidates) {
    const ref = sessionRefOf(number, ctx.ownerId);
    if (await isWhatsAppConnected(ctx.actorId, undefined, ref)) return { number, ref };
  }
  return null;
}

/** Estado en vivo de un número (el worker); un worker que no responde = disconnected, sin romper la lista. */
export async function liveNumberState(number: WhatsAppNumber, actorId: string, payerId: string) {
  try {
    return await getWhatsAppSession(actorId, undefined, sessionRefOf(number, payerId));
  } catch {
    return null;
  }
}
