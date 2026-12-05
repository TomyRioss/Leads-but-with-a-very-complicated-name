// Inbox / Outbox de "Mis propuestas": reglas puras de orden, filtro de cuenta/canal, permisos y paginación. Sin imports de valor: el selfcheck las corre con node plano.
// Inbox = conversaciones donde el lead RESPONDIÓ (una fila por lead, la respuesta más reciente primero). Outbox = mensajes enviados (más nuevo primero).

import type { LeadContact } from "./lead-suite";

export const BOX_ACCOUNTS = ["own", "business"] as const;
export type BoxAccount = (typeof BOX_ACCOUNTS)[number];
export type AccountFilter = "all" | BoxAccount;
export const BOX_CHANNELS = ["whatsapp", "email"] as const;
export type BoxChannel = (typeof BOX_CHANNELS)[number];
export type ChannelFilter = "all" | BoxChannel;

/** Conversaciones / mensajes que devuelve cada página. */
export const BOX_PAGE_SIZE = 25;
/** Respuestas que se revisan por página para armar las conversaciones (una consulta). */
export const BOX_SCAN_ROWS = 100;

export type BoxCursor = { at: string; id: string };
export type BoxRole = "owner" | "admin" | "seller" | null | undefined;

/** Respuesta recibida por un lead: el contacto "replied" + la cuenta por la que entró. */
export type InboxItem = { key: string; contact: LeadContact; account: BoxAccount; preview: string };
export type OutboxItem = { id: string; leadId: string; leadName: string; channel: BoxChannel; account: BoxAccount; at: string; subject: string; text: string };
export type BoxPage<T> = {
  businessId: string;
  items: T[];
  nextCursor: string | null;
  /** Opciones del alternador de cuenta; con una sola opción no se muestra. */
  accountOptions: AccountFilter[];
  /** Filtro de cuenta realmente aplicado (el servidor lo fuerza según el rol). */
  account: AccountFilter;
  /** false = el filtro por cuenta no está disponible todavía (migración 1797700000 sin aplicar). */
  accountReady: boolean;
  /** Solo Inbox: false = las respuestas por correo no se leen (Gmail solo tiene el permiso de enviar). */
  emailSync?: boolean;
};

const RECORD_ID = /^[a-zA-Z0-9]{1,30}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export const isAccountFilter = (value: unknown): value is AccountFilter => value === "all" || value === "own" || value === "business";
export const isChannelFilter = (value: unknown): value is ChannelFilter => value === "all" || value === "whatsapp" || value === "email";
/** Param de URL → filtro válido; inválido = null (la ruta responde 400), ausente = "all". */
export const parseAccountFilter = (value: string | null): AccountFilter | null => (value === null || value === "" ? "all" : isAccountFilter(value) ? value : null);
export const parseChannelFilter = (value: string | null): ChannelFilter | null => (value === null || value === "" ? "all" : isChannelFilter(value) ? value : null);

/**
 * Qué cuentas ve cada rol. Dueño y admin: todo lo del negocio (sin alternador; no tienen cuenta personal).
 * Vendedor: sus mensajes y, solo si el dueño habilitó el Gmail o el WhatsApp del negocio para vendedores, también los de la cuenta del negocio;
 * sin esa habilitación solo ve los de su cuenta personal. Sin rol = sin acceso (nada).
 */
export function resolveAccountAccess(input: { role: BoxRole; sellerBusinessEnabled: boolean; requested: AccountFilter }): { account: AccountFilter; options: AccountFilter[] } {
  if (!input.role) return { account: "own", options: [] };
  if (input.role !== "seller") return { account: "all", options: ["all"] };
  if (!input.sellerBusinessEnabled) return { account: "own", options: ["own"] };
  return { account: input.requested, options: ["all", "own", "business"] };
}

/**
 * Filtro PocketBase por cuenta, o "" si no filtra. `own`: solo lo enviado por la cuenta personal de quien pregunta. `business`: todo lo que no es "own"
 * (vacío = cuenta del negocio). Un vendedor con "all" nunca ve la cuenta personal de otro miembro.
 */
export function accountClause(account: AccountFilter, role: BoxRole, actorId: string, quote: (value: string) => string): string {
  if (account === "own") return `(account = "own" && sender = ${quote(actorId)})`;
  if (account === "business") return `account != "own"`;
  return role === "seller" ? `(account != "own" || sender = ${quote(actorId)})` : "";
}

/** Canales de mensajería (Inbox y Outbox solo muestran WhatsApp y correo). */
export function channelClause(channel: ChannelFilter): string {
  return channel === "all" ? `(channel = "whatsapp" || channel = "email")` : `channel = "${channel}"`;
}

/** Contactos anteriores al cursor en el orden (contacted_at desc, id desc). `toPb` convierte ISO al formato de fecha de PocketBase. */
export function cursorClause(cursor: BoxCursor, quote: (value: string) => string, toPb: (iso: string) => string): string {
  const at = quote(toPb(cursor.at));
  return `(contacted_at < ${at} || (contacted_at = ${at} && id < ${quote(cursor.id)}))`;
}

export function encodeBoxCursor(cursor: BoxCursor): string {
  return Buffer.from(JSON.stringify({ a: cursor.at, i: cursor.id })).toString("base64url");
}

/** null si el token no es un cursor válido. */
export function decodeBoxCursor(token: string): BoxCursor | null {
  if (token.length > 200) return null;
  try {
    const value = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as { a?: unknown; i?: unknown };
    if (typeof value.a !== "string" || typeof value.i !== "string" || !ISO.test(value.a) || Number.isNaN(Date.parse(value.a)) || !RECORD_ID.test(value.i)) return null;
    return { at: value.a, id: value.i };
  } catch {
    return null;
  }
}

type ReplyRow = { id: string; leadId: string; contactedAt: string };

/**
 * Conversaciones a partir de las respuestas escaneadas (más nuevas primero): descarta las automáticas (regla de 2 minutos, `automaticIds`),
 * deja una fila por lead (su respuesta más reciente) y corta en `limit`. `more` = hay que seguir (quedan conversaciones sin mostrar o el escaneo llegó al tope).
 * El cursor es la respuesta más vieja de la última conversación devuelta: la página siguiente sigue desde ahí (un lead ya mostrado puede repetirse: el cliente lo une por leadId).
 */
export function pickConversations<T extends ReplyRow>(rows: readonly T[], automaticIds: ReadonlySet<string>, limit: number, scanLimit: number): { picked: T[]; nextCursor: BoxCursor | null } {
  const sorted = [...rows].sort((a, b) => Date.parse(b.contactedAt) - Date.parse(a.contactedAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const seen = new Set<string>();
  const all: T[] = [];
  for (const row of sorted) {
    if (automaticIds.has(row.id) || seen.has(row.leadId)) continue;
    seen.add(row.leadId);
    all.push(row);
  }
  const picked = all.slice(0, Math.max(0, limit));
  const truncated = all.length > picked.length || rows.length >= scanLimit;
  const last = picked[picked.length - 1];
  if (!truncated || !last) return { picked, nextCursor: null };
  // Seguir desde la última respuesta del escaneo si se mostró todo lo escaneado; si no, desde la última conversación mostrada.
  const from = all.length > picked.length ? last : sorted[sorted.length - 1];
  return { picked, nextCursor: { at: from.contactedAt, id: from.id } };
}

/** Une una página nueva a lo ya cargado sin repetir: Inbox por lead (gana la respuesta más reciente), Outbox por id. */
export function mergePage<T>(current: readonly T[], more: readonly T[], keyOf: (item: T) => string, atOf: (item: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const item of [...current, ...more]) {
    const key = keyOf(item);
    const existing = byKey.get(key);
    if (!existing || Date.parse(atOf(item)) > Date.parse(atOf(existing))) byKey.set(key, item);
  }
  return [...byKey.values()].sort((a, b) => Date.parse(atOf(b)) - Date.parse(atOf(a)));
}

/** Texto corto de una respuesta para la lista (una línea, sin saltos). */
export function previewOf(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
