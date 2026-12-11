import { timingSafeEqual } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { getUserLead } from "@/lib/server/lead-suite";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { getPlanLimits } from "@/lib/server/usage-limits";
import { getActiveBusinessId } from "@/lib/server/workspace/active";
import { getBusiness, listOwnedBusinesses } from "@/lib/server/workspace/repository";

// Client for the WhatsApp worker (services/whatsapp-worker, Baileys). One linked WhatsApp per business (the user's
// active one, resolved here on the server); plan, credits and the worker's monthly cap stay per account, so every call
// also sends the owner. The worker owns sessions and the send queue, this app only talks to it with a shared secret
// and records what it reports back.

export type WhatsAppStatus = "disconnected" | "connecting" | "qr" | "connected";
/** sentThisMonth / monthlyLimit: the owner account's count and the plan cap the app last reported to the worker (0 = none reported yet), month in Buenos Aires time. The app resolves the cap (workerMonthlyLimit) and enforces it before queueing (whatsAppMonthlyUsage). */
export type WhatsAppSession = { status: WhatsAppStatus; qr: string | null; phone: string | null; sentThisMonth: number; monthlyLimit: number; queued: number };
export type WhatsAppOutgoing = { ref: string; leadId: string; phone: string; text: string };
export type WhatsAppEnqueueResult = { queued: string[]; duplicates: string[]; invalid: { ref: string; reason: string }[]; etaSeconds: number };
export type WhatsAppMessageStatus = { status: "queued" | "sent" | "failed" | "unknown"; connection: WhatsAppStatus };

/** `false` = the business' session; a string = the member's own session, counted on this payer's (business owner's) monthly quota. */
/** Sesión de un número concreto (whatsapp_numbers): clave de sesión del worker + cuenta (dueño del negocio) a la que cuenta el cupo mensual. */
export type WhatsAppSessionRef = { sessionId: string; payerId: string };
export type OwnWhatsApp = string | false | WhatsAppSessionRef;

export const WHATSAPP_BATCH_MAX = 10;
export const WHATSAPP_TEXT_MAX = 1500;
const TIMEOUT_MS = 10_000;
// onWhatsApp checks run per number before queueing.
const ENQUEUE_TIMEOUT_MS = 30_000;
const RECORD_ID = /^[a-zA-Z0-9]{15}$/;

export class WhatsAppNotConnectedError extends Error {
  constructor() { super("WhatsApp is not connected."); this.name = "WhatsAppNotConnectedError"; }
}
export class WhatsAppUnavailableError extends Error {
  constructor(detail: string) { super(`WhatsApp worker unavailable: ${detail}`); this.name = "WhatsAppUnavailableError"; }
}

function config() {
  const url = process.env.WHATSAPP_WORKER_URL?.trim();
  const secret = process.env.WHATSAPP_WORKER_SECRET?.trim();
  return url && secret && secret.length >= 32 ? { url: url.replace(/\/+$/, ""), secret } : null;
}

export const isWhatsAppConfigured = () => config() !== null;

/** Worker → app callbacks carry the same shared secret. */
export function isWorkerRequest(request: Request) {
  const secret = config()?.secret;
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function worker<T>(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
  const cfg = config();
  if (!cfg) throw new WhatsAppUnavailableError("not_configured");
  let response: Response;
  try {
    response = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.secret}`, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new WhatsAppUnavailableError(error instanceof Error ? error.name : "fetch_failed");
  }
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (response.status === 409 && body.error === "not_connected") throw new WhatsAppNotConnectedError();
  if (!response.ok) throw new WhatsAppUnavailableError(`status_${response.status}`);
  return body as T;
}

const LIMIT_TTL_MS = 30_000;
const LIMIT_CACHE_MAX = 500;
const limitCache = new Map<string, { limit: number; at: number }>();

/**
 * Monthly WhatsApp cap of an account (the owner's plan: standard or custom, via getPlanLimits), sent to the worker on every session
 * call: the worker has no fixed cap of its own. Cached 30 s per owner (a plan change reaches the worker within that time).
 * undefined = could not be resolved: the call goes without it and the worker keeps the last value it knew (or sends nothing).
 */
export async function workerMonthlyLimit(ownerId: string): Promise<number | undefined> {
  if (!RECORD_ID.test(ownerId)) return undefined;
  const hit = limitCache.get(ownerId);
  if (hit && Date.now() - hit.at < LIMIT_TTL_MS) return hit.limit;
  try {
    const { whatsappMonthly } = await getPlanLimits(ownerId);
    const limit = Number.isFinite(whatsappMonthly) ? Math.min(1_000_000, Math.max(0, Math.trunc(whatsappMonthly))) : 1_000_000;
    if (limitCache.size >= LIMIT_CACHE_MAX) limitCache.delete(limitCache.keys().next().value as string);
    limitCache.set(ownerId, { limit, at: Date.now() });
    return limit;
  } catch {
    return undefined;
  }
}

/** Worker path for a business session; `owner` (users.id) goes on every call so the worker counts caps per account, and `limit` is that account's monthly cap. Throws on invalid ids. */
export function workerSessionPath(businessId: string, ownerId: string, suffix = "", params?: URLSearchParams, limit?: number): string {
  if (!RECORD_ID.test(businessId)) throw new Error("Invalid business id.");
  if (!RECORD_ID.test(ownerId)) throw new Error("Invalid owner id.");
  const query = new URLSearchParams(params);
  query.set("owner", ownerId);
  if (limit !== undefined && Number.isInteger(limit) && limit >= 0) query.set("limit", String(limit));
  return `/sessions/${businessId}${suffix}?${query}`;
}

/**
 * Session path of a business. With `businessId` (a record's own business) it is verified as the user's and never replaced by the
 * active one: a business that is not the user's (or no longer exists) means not connected. Without it, the user's active
 * business; no active business means nothing can be linked.
 * `personal`: the member's own session (keyed by `userId`, `businessId` ignored). Its value is the PAYER (the business owner): the worker
 * counts the monthly cap per owner account, so a seller's own sends and queue add up to the business' plan quota, same as its emails.
 */
async function sessionPath(userId: string, suffix = "", params?: URLSearchParams, businessId?: string, personal: OwnWhatsApp = false) {
  if (!RECORD_ID.test(userId)) throw new Error("Invalid user id.");
  // A specific number (whatsapp_numbers): its own session key, any kind; the business/personal arguments are not used to find it.
  if (personal && typeof personal === "object") return workerSessionPath(personal.sessionId, personal.payerId, suffix, params, await workerMonthlyLimit(personal.payerId));
  // A member's own WhatsApp: the worker session is keyed by the member's user id, but its owner account is the business owner's (the payer).
  if (personal) return workerSessionPath(userId, personal, suffix, params, await workerMonthlyLimit(personal));
  const business = businessId ? (await getBusiness(userId, businessId))?.id ?? "" : await getActiveBusinessId(userId);
  if (!business) throw new WhatsAppNotConnectedError();
  return workerSessionPath(business, userId, suffix, params, await workerMonthlyLimit(userId));
}

const NO_BUSINESS_SESSION: WhatsAppSession = { status: "disconnected", qr: null, phone: null, sentThisMonth: 0, monthlyLimit: 0, queued: 0 };

export async function getWhatsAppSession(userId: string, businessId?: string, personal: OwnWhatsApp = false): Promise<WhatsAppSession> {
  let path: string;
  try {
    path = await sessionPath(userId, "", undefined, businessId, personal);
  } catch (error) {
    if (error instanceof WhatsAppNotConnectedError) return { ...NO_BUSINESS_SESSION };
    throw error;
  }
  return worker<WhatsAppSession>(path);
}
export const getWhatsAppMessageStatus = async (userId: string, ref: string, businessId?: string, personal: OwnWhatsApp = false) =>
  worker<WhatsAppMessageStatus>(await sessionPath(userId, `/messages/${encodeURIComponent(ref)}`, undefined, businessId, personal));
export const getWhatsAppMessageStatuses = async (userId: string, refs: string[], businessId?: string) => {
  if (!refs.length || refs.length > 25 || refs.some((ref) => !/^[a-f0-9]{40}$/.test(ref))) throw new Error("Invalid WhatsApp message refs.");
  const query = new URLSearchParams(refs.map((ref) => ["ref", ref]));
  return worker<{ statuses: Record<string, WhatsAppMessageStatus["status"]>; connection: WhatsAppStatus }>(await sessionPath(userId, "/messages", query, businessId));
};
/** Foto de perfil del contacto vista desde esa sesión (URL del CDN de WhatsApp, vence); null si no tiene o es privada. `phone` = solo dígitos. */
export async function getWhatsAppProfilePicture(userId: string, phone: string, businessId?: string, personal: OwnWhatsApp = false): Promise<string | null> {
  if (!/^[1-9][0-9]{7,14}$/.test(phone)) return null;
  const { url } = await worker<{ url: string | null }>(await sessionPath(userId, "/profile-picture", new URLSearchParams({ phone }), businessId, personal));
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}
export const startWhatsAppSession = async (userId: string, businessId?: string, personal: OwnWhatsApp = false) => worker<WhatsAppSession>(await sessionPath(userId, "/start", undefined, businessId, personal), { method: "POST" });
const PAIRING_TIMEOUT_MS = 20_000;
/** Vinculación por número: el worker abre la sesión si hace falta y devuelve el código de 8 caracteres. `phone` = solo dígitos (E.164 sin +). */
export async function requestWhatsAppPairingCode(userId: string, phone: string, businessId?: string, personal: OwnWhatsApp = false) {
  return worker<{ code: string }>(await sessionPath(userId, "/pairing-code", undefined, businessId, personal), { method: "POST", body: JSON.stringify({ phone }) }, PAIRING_TIMEOUT_MS);
}
export const stopWhatsAppSession = async (userId: string, businessId?: string, personal: OwnWhatsApp = false) => worker<{ status: WhatsAppStatus }>(await sessionPath(userId, "", undefined, businessId, personal), { method: "DELETE" });
/** Cierra la sesión de un negocio puntual (p. ej. antes de borrarlo), sin pasar por el negocio activo. El caller verifica que sea de ownerId. */
export const stopBusinessWhatsAppSession = (businessId: string, ownerId: string) =>
  worker<{ status: WhatsAppStatus }>(workerSessionPath(businessId, ownerId), { method: "DELETE" });

export async function isWhatsAppConnected(userId: string, businessId?: string, personal: OwnWhatsApp = false) {
  if (!isWhatsAppConfigured()) return false;
  try {
    return (await getWhatsAppSession(userId, businessId, personal)).status === "connected";
  } catch {
    return false;
  }
}

/** `businessId`: business whose linked WhatsApp sends (the record's own); omitted → the active one. `personal`: the member's own WhatsApp. */
export async function enqueueWhatsApp(userId: string, items: WhatsAppOutgoing[], businessId?: string, personal: OwnWhatsApp = false) {
  return worker<WhatsAppEnqueueResult>(await sessionPath(userId, "/messages", undefined, businessId, personal), { method: "POST", body: JSON.stringify({ items: items.slice(0, WHATSAPP_BATCH_MAX) }) }, ENQUEUE_TIMEOUT_MS);
}

/** International number as digits (E.164 without +), or "" when it isn't a valid international number. */
export function whatsAppDigits(raw: string) {
  const value = raw.trim();
  const fromLink = value.match(/(?:wa\.me\/|phone=)\+?(\d{8,15})/i)?.[1];
  const candidate = fromLink ? `+${fromLink}` : value.startsWith("00") ? `+${value.slice(2)}` : value;
  if (!candidate.startsWith("+")) return "";
  const parsed = parsePhoneNumberFromString(candidate);
  return parsed?.isValid() ? parsed.number.slice(1) : "";
}

/** The lead's WhatsApp (explicit field first, then its phone) as digits; "" if none is usable. Ownership checked. */
export async function getLeadWhatsApp(userId: string, leadId: string) {
  const lead = await getUserLead(userId, leadId);
  if (!lead) return "";
  const row = await pocketBaseFetch<{ whatsapp?: string }>(`/api/collections/leads/records/${encodeURIComponent(lead.id)}?fields=whatsapp`).catch(() => ({ whatsapp: "" }));
  return whatsAppDigits(row.whatsapp ?? "") || whatsAppDigits(lead.phone);
}

// ---------- Number check ----------
// Numbers are checked with leadta's own linked WhatsApp (the staff account), so users don't need to connect theirs.

const CHECK_ACCOUNT_EMAIL = "staff@leadta.com";
const CHECK_CHUNK = 25;
// Pause between worker calls: bursts of lookups are what gets a number flagged.
const CHECK_PAUSE_MS = 1_500;
let checkAccountId: string | null = null;

async function getCheckAccountId() {
  if (checkAccountId) return checkAccountId;
  const query = new URLSearchParams({ filter: `email = ${JSON.stringify(CHECK_ACCOUNT_EMAIL)}`, perPage: "1", fields: "id" });
  const found = await pocketBaseFetch<{ items: { id: string }[] }>(`/api/collections/users/records?${query}`);
  checkAccountId = found.items[0]?.id ?? null;
  if (!checkAccountId) throw new WhatsAppNotConnectedError();
  return checkAccountId;
}

const CHECK_SESSION_TTL_MS = 60_000;
const CHECK_SESSION_CANDIDATES_MAX = 8;
let checkSession: { key: string; at: number } | null = null;

/**
 * Fallback del check: el WhatsApp propio de quien consulta (cuenta resuelta con la misma regla que los envíos: negocio o propia del
 * vendedor). Se resuelve de forma perezosa: solo se consulta cuando la sesión del staff no está conectada. null = no tiene cuenta usable.
 */
export type CheckVia = { userId: string; businessId?: string; personal?: OwnWhatsApp };
export type CheckViaProvider = () => Promise<CheckVia | null>;

/** Staff session: the first of its own sessions that is connected (active business first, then its other businesses, then the legacy user-keyed one). null = none connected. */
async function staffCheckPath(suffix: string): Promise<string | null> {
  const staffId = await getCheckAccountId().catch((error) => {
    if (error instanceof WhatsAppNotConnectedError) return null; // staff account missing: same as "its session is down"
    throw error;
  });
  if (!staffId) return null;
  const now = Date.now();
  if (checkSession && now - checkSession.at < CHECK_SESSION_TTL_MS) return workerSessionPath(checkSession.key, staffId, suffix);
  const active = await getActiveBusinessId(staffId).catch(() => "");
  const owned = await listOwnedBusinesses(staffId).catch(() => []);
  const keys = [...new Set([active, ...owned.map((business) => business.id), staffId].filter(Boolean))].slice(0, CHECK_SESSION_CANDIDATES_MAX);
  for (const key of keys) {
    const state = await worker<WhatsAppSession>(workerSessionPath(key, staffId)).catch((error) => {
      if (error instanceof WhatsAppNotConnectedError) return null;
      throw error;
    });
    if (state?.status === "connected") {
      checkSession = { key, at: now };
      return workerSessionPath(key, staffId, suffix);
    }
  }
  checkSession = null;
  return null;
}

/** The caller's own linked WhatsApp as the checking session (never cached: it depends on who asks). null = not connected. */
async function ownCheckPath(suffix: string, via: CheckViaProvider | undefined): Promise<string | null> {
  const account = await via?.();
  if (!account) return null;
  // A worker that does not answer throws (unavailable); only a session that is not "connected" means "not connected".
  if ((await getWhatsAppSession(account.userId, account.businessId, account.personal ?? false)).status !== "connected") return null;
  return sessionPath(account.userId, suffix, undefined, account.businessId, account.personal ?? false);
}

/**
 * Checking session: leadta's staff session first (users don't need to connect theirs); if it is down, the caller's own linked
 * WhatsApp. Throws WhatsAppNotConnectedError only when neither is connected; a worker that does not answer throws WhatsAppUnavailableError.
 */
async function checkSessionPath(suffix = "", via?: CheckViaProvider) {
  const path = (await staffCheckPath(suffix)) ?? (await ownCheckPath(suffix, via));
  if (!path) throw new WhatsAppNotConnectedError();
  return path;
}

/** phone digits (see whatsAppDigits) -> registered on WhatsApp; null when the lookup failed. Throws when the staff session is down. */
export async function checkWhatsAppNumbers(phones: string[], via?: CheckViaProvider): Promise<Map<string, boolean | null>> {
  const unique = [...new Set(phones)];
  const out = new Map<string, boolean | null>();
  if (!unique.length) return out;
  const path = await checkSessionPath("/check", via);
  for (let offset = 0; offset < unique.length; offset += CHECK_CHUNK) {
    if (offset) await new Promise((resolve) => setTimeout(resolve, CHECK_PAUSE_MS));
    const chunk = unique.slice(offset, offset + CHECK_CHUNK);
    const { results } = await worker<{ results: Record<string, boolean | null> }>(path, { method: "POST", body: JSON.stringify({ phones: chunk }) }, ENQUEUE_TIMEOUT_MS).catch((error) => {
      checkSession = null; // the cached session may be the one that just dropped: resolve again next time
      throw error;
    });
    for (const phone of chunk) out.set(phone, typeof results[phone] === "boolean" ? results[phone] : null);
  }
  return out;
}

export type WhatsAppCheckState = "ok" | "not_connected" | "unavailable";

/**
 * Can numbers be checked now? "not_connected" = no usable linked session (staff's nor the caller's): the user can fix it by connecting
 * WhatsApp. "unavailable" = the worker is not configured or does not answer: nothing the user can do, try later.
 */
export async function getWhatsAppCheckState(via?: CheckViaProvider): Promise<WhatsAppCheckState> {
  if (!isWhatsAppConfigured()) return "unavailable";
  try {
    await checkSessionPath("", via);
    return "ok";
  } catch (error) {
    // Log the reason (never the secret) so "not connected" and "worker down" can be told apart.
    console.error("WhatsApp check session unavailable:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
    return error instanceof WhatsAppNotConnectedError ? "not_connected" : "unavailable";
  }
}
