// Varios números de WhatsApp por negocio y por usuario. Reglas puras (el selfcheck las corre con node plano): quién ve y usa cada número
// y en qué orden se prueban al enviar. Un número de negocio es compartido; uno personal es solo de su dueño.

import type { TeamRole } from "./teams";

export const WHATSAPP_NUMBER_KINDS = ["personal", "business"] as const;
export type WhatsAppNumberKind = (typeof WHATSAPP_NUMBER_KINDS)[number];
export type WhatsAppNumberStatus = "disconnected" | "connecting" | "qr" | "connected";

/** Topes por negocio (números de negocio) y por usuario (personales). */
export const MAX_BUSINESS_NUMBERS = 5;
export const MAX_PERSONAL_NUMBERS = 3;
/** Id del número virtual de un negocio que todavía no tiene fila (antes de la migración o negocio nuevo): usa la sesión histórica businessId. */
export const LEGACY_NUMBER_ID = "legacy";

export const isNumberKind = (value: unknown): value is WhatsAppNumberKind => value === "personal" || value === "business";

export type WhatsAppNumber = {
  id: string;
  businessId: string;
  /** "" = del negocio. */
  ownerUserId: string;
  kind: WhatsAppNumberKind;
  /** Solo dígitos; "" si no se conoce. */
  phone: string;
  label: string;
  sessionId: string;
  /** Último estado guardado (informativo; el vivo lo da el worker). */
  status?: WhatsAppNumberStatus;
};

export type NumberViewer = {
  userId: string;
  role: TeamRole | null | undefined;
  /** El dueño habilitó el WhatsApp del negocio para vendedores (businesses.sellers_use_whatsapp). */
  sellersUseBusiness: boolean;
};

/** Un vendedor usa los números del negocio solo si el dueño lo habilitó; dueño y admin siempre. Sin rol = nada. */
export const canUseBusinessNumbers = (viewer: Pick<NumberViewer, "role" | "sellersUseBusiness">) =>
  viewer.role === "owner" || viewer.role === "admin" ? true : viewer.role === "seller" ? viewer.sellersUseBusiness : false;

/** Solo dueño y admin vinculan o desvinculan números del negocio. */
export const canManageBusinessNumbers = (role: TeamRole | null | undefined) => role === "owner" || role === "admin";

/**
 * Números que `viewer` puede usar para enviar en `businessId`: sus personales (de cualquier negocio) más los del negocio si su rol lo permite.
 * Nunca incluye un personal ajeno, aunque venga en `rows`.
 */
export function availableNumbers(rows: readonly WhatsAppNumber[], viewer: NumberViewer, businessId: string): WhatsAppNumber[] {
  if (!viewer.role) return [];
  const business = canUseBusinessNumbers(viewer);
  return rows.filter((row) =>
    row.kind === "personal" ? row.ownerUserId === viewer.userId : row.businessId === businessId && business);
}

export type OrderInput = {
  viewer: NumberViewer;
  /** Elegido explícitamente para este envío. */
  preferredId?: string | null;
  /** Predeterminado del usuario en este negocio. */
  defaultId?: string | null;
  /** Elección anterior del vendedor (business_members.whatsapp_account), solo si no hay predeterminado. */
  legacySelection?: "own" | "business" | null;
};

/**
 * Números a probar para un envío, en orden. `strict` = hay un número elegido (explícito o predeterminado): se usa ese y, si no está conectado,
 * el envío no sale por otro (nunca se manda por un número que el usuario no eligió). Sin elección: el primero conectado de la lista.
 */
export function orderCandidates(available: readonly WhatsAppNumber[], input: OrderInput): { candidates: WhatsAppNumber[]; strict: boolean } {
  const preferred = input.preferredId ? available.find((row) => row.id === input.preferredId) : undefined;
  if (input.preferredId) return { candidates: preferred ? [preferred] : [], strict: true };
  const chosen = input.defaultId ? available.find((row) => row.id === input.defaultId) : undefined;
  if (chosen) return { candidates: [chosen], strict: true };
  const personal = available.filter((row) => row.kind === "personal");
  const business = available.filter((row) => row.kind === "business");
  if (input.legacySelection === "own") return { candidates: personal, strict: false };
  if (input.legacySelection === "business") return { candidates: [...business, ...personal], strict: false };
  // Dueño y admin: el del negocio primero. Vendedor: el suyo primero.
  return { candidates: input.viewer.role === "seller" ? [...personal, ...business] : [...business, ...personal], strict: false };
}

/** Número que figura como predeterminado en la lista: el elegido si sigue disponible, o el primero por la regla de orden. */
export function effectiveDefaultId(available: readonly WhatsAppNumber[], input: Omit<OrderInput, "preferredId">): string | null {
  return orderCandidates(available, input).candidates[0]?.id ?? null;
}

/** Cuántos números más puede crear `viewer`: personales del propio usuario; de negocio, los del negocio. */
export function canAddNumber(kind: WhatsAppNumberKind, rows: readonly WhatsAppNumber[], viewer: NumberViewer, businessId: string): boolean {
  if (kind === "business") return canManageBusinessNumbers(viewer.role) && rows.filter((row) => row.kind === "business" && row.businessId === businessId).length < MAX_BUSINESS_NUMBERS;
  return Boolean(viewer.role) && rows.filter((row) => row.kind === "personal" && row.ownerUserId === viewer.userId).length < MAX_PERSONAL_NUMBERS;
}

/** Quién puede vincular / desvincular / borrar este número: el dueño del personal, o dueño y admin del negocio. */
export function canManageNumber(row: Pick<WhatsAppNumber, "kind" | "ownerUserId">, viewer: Pick<NumberViewer, "userId" | "role">): boolean {
  return row.kind === "personal" ? row.ownerUserId === viewer.userId : canManageBusinessNumbers(viewer.role);
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Id de sesión nuevo: 15 alfanuméricos (el formato de ids que exige el worker). `bytes` = fuente aleatoria. */
export function newSessionId(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < 15; index += 1) out += ALPHABET[bytes[index] % ALPHABET.length];
  return out;
}

/**
 * Id de sesión de un número recién creado. El primero de su tipo conserva la clave histórica (businessId / userId) para que las rutas anteriores
 * y las sesiones ya vinculadas sigan siendo las mismas; los siguientes (o si esa clave ya está tomada) usan un id nuevo.
 */
export function sessionIdForNew(legacyKey: string, taken: ReadonlySet<string>, bytes: Uint8Array): string {
  if (!taken.has(legacyKey)) return legacyKey;
  let candidate = newSessionId(bytes);
  // Con 36^15 combinaciones no se repite; el bucle solo cubre el caso imposible sin colgarse.
  for (let attempt = 0; attempt < 4 && taken.has(candidate); attempt += 1) candidate = newSessionId(bytes.map((byte) => (byte + attempt + 1) & 0xff));
  return candidate;
}

/** Teléfono para mostrar: completo para quien administra el número, solo los últimos 4 dígitos para el resto. */
export function displayPhone(phone: string, full: boolean): string {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  return full || digits.length <= 4 ? digits : `•••• ${digits.slice(-4)}`;
}
