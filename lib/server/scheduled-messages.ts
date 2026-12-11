import { createHash, randomUUID } from "node:crypto";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { getLeadPainBrief, getUserLead, recordLeadContact } from "@/lib/server/lead-suite";
import { GmailNotConnectedError, isValidEmail, sendGmail } from "@/lib/server/google-gmail";
import { accountTag, canSendVia, ownWhatsApp, resolveSendAccount } from "@/lib/server/teams/send-accounts";
import { peekSendCaps, reserveSend } from "@/lib/server/send-caps";
import { buenosAiresDay } from "@/lib/channel-accounts";
import { sendCapCode, type SendCapCode, type SendCapKind } from "@/lib/send-caps";
import { reserveGmailDailyUsage } from "@/lib/server/gmail-daily-usage";
import { enqueueWhatsApp, getLeadWhatsApp, getWhatsAppMessageStatus, getWhatsAppSession, WhatsAppNotConnectedError, WHATSAPP_TEXT_MAX } from "@/lib/server/whatsapp";
import { getPlanLimits } from "@/lib/server/usage-limits";
import { getActiveBusinessId } from "@/lib/server/workspace/active";
import { can } from "@/lib/teams";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { cleanBusinessId } from "@/lib/send-business";
import { withScope, type BusinessScope, type Owner } from "@/lib/server/business-scope";
import type { PendingPayload } from "@/lib/server/lead-suite-agent";
import { followupBlock } from "@/lib/server/followups";

// "Programados": emails and WhatsApp messages scheduled from Leadtita cards. Rows live in PocketBase (server-only);
// /api/scheduled/dispatch, called every minute by the WhatsApp worker, sends the due ones through the same paths as
// an immediate send (Gmail daily quota, WhatsApp worker queue, Lead Suite contact log).

export type ScheduledChannel = "email" | "whatsapp";
export type ScheduledStatus = "scheduled" | "sending" | "queued" | "sent" | "delivered" | "failed" | "cancelled";
/** `businessId`: business the message goes out through ("" on rows created before it was stored). */
/** "followup" = seguimiento automático de Lead Suite (lo crea lib/server/followups-run.ts; no cuenta contra los programados del plan). */
export type ScheduledKind = "manual" | "followup";
export type ScheduledMessage = { id: string; businessId: string; kind: ScheduledKind; /** Posición del seguimiento (1..5); 0 en los manuales. */ followupStep: number; channel: ScheduledChannel; leadId: string; leadName: string; recipient: string; subject: string; body: string; sendAt: string; status: ScheduledStatus; error: string; sentAt: string };
type Row = { id: string; user: string; business?: string; /** Vacío (filas anteriores a la migración 1798400000) = manual. */ kind?: ScheduledKind; followup_step?: number; channel: ScheduledChannel; lead_id: string; lead_name?: string; recipient: string; subject?: string; body: string; send_at: string; status: ScheduledStatus; error?: string; sent_at?: string; updated?: string; /** Quien programó (miembro que envía); vacío = el dueño. */ sender?: string };

export const SCHEDULABLE_KINDS = new Set(["send_email", "send_email_batch", "send_whatsapp_batch"]);
const RECORDS = "/api/collections/scheduled_messages/records";
const ID = /^[a-zA-Z0-9]{15}$/;
const MIN_AHEAD_MS = 30_000;
const MAX_AHEAD_MS = 90 * 24 * 60 * 60_000;
const EMAIL_BODY_MAX = 5000;
const SUBJECT_MAX = 200;
const DUE_BATCH = 50;
// Pages of due rows read per tick while looking for DUE_BATCH eligible ones (an account with many due emails fills whole pages).
const DUE_MAX_PAGES = 20;
// A row left in "sending" this long was interrupted mid-send: shown as failed so the user decides (it may have gone out).
const STALE_SENDING_MS = 10 * 60_000;

export class ScheduleError extends Error {
  // Plain field (no parameter property) so the file runs under node --experimental-strip-types.
  readonly code: "invalid_send_at" | "not_found" | "not_editable" | "invalid" | "recipient_missing" | "needs_gmail" | "needs_whatsapp" | "schedule_limit" | "whatsapp_monthly_limit" | SendCapCode;
  constructor(code: ScheduleError["code"]) { super(code); this.code = code; this.name = "ScheduleError"; }
}

const quote = (value: string) => JSON.stringify(value);
/** PocketBase stores and filters dates as "YYYY-MM-DD HH:MM:SS.sssZ". */
const pbDate = (iso: string) => iso.replace("T", " ");
const isoDate = (value?: string) => (value ? new Date(value.replace(" ", "T")).toISOString() : "");
const emailLog = (subject: string, body: string) => `${subject}\n\n${body}`.slice(0, 4000); // same format as leadtita-tools

function toMessage(row: Row): ScheduledMessage {
  return { id: row.id, businessId: cleanBusinessId(row.business), kind: row.kind === "followup" ? "followup" : "manual", followupStep: row.kind === "followup" && typeof row.followup_step === "number" ? row.followup_step : 0, channel: row.channel, leadId: row.lead_id, leadName: row.lead_name ?? "", recipient: row.recipient, subject: row.subject ?? "", body: row.body, sendAt: isoDate(row.send_at), status: row.status, error: row.error ?? "", sentAt: isoDate(row.sent_at) };
}

/** ISO date at least 30 s and at most 90 days ahead, or null. */
export function parseSendAt(value: unknown, now = Date.now()): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const time = new Date(value).getTime();
  if (Number.isNaN(time) || time < now + MIN_AHEAD_MS || time > now + MAX_AHEAD_MS) return null;
  return new Date(time).toISOString();
}

/** Start of the current month, Buenos Aires time. ponytail: fixed UTC-3 offset (Argentina has no DST). */
function monthStartIso(now = Date.now()) {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit" }).format(new Date(now)).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1, 3)).toISOString();
}

async function countRows(userId: string, filter: string) {
  const params = new URLSearchParams({ filter: `user = ${quote(userId)} && ${filter}`, fields: "id", perPage: "1" });
  return (await pocketBaseFetch<{ totalItems: number }>(`${RECORDS}?${params}`)).totalItems;
}

/**
 * WhatsApp quota is monthly (per plan): sent this month + waiting in the worker queue + scheduled and not sent yet.
 * Scheduling consumes it right away, so the counter and the limit already include what is programmed.
 */
export async function whatsAppMonthlyUsage(userId: string, businessId?: string) {
  const [session, scheduled, limits] = await Promise.all([
    getWhatsAppSession(userId, businessId).catch(() => null),
    countRows(userId, `channel = "whatsapp" && (status = "scheduled" || status = "sending")`),
    getPlanLimits(userId),
  ]);
  const limit = limits.whatsappMonthly;
  const used = (session?.sentThisMonth ?? 0) + (session?.queued ?? 0) + scheduled;
  return { used: Math.min(limit, used), limit, remaining: Math.max(0, limit - used) };
}

/**
 * Schedules left this month for `channel`. Without a plan: 10 across every channel (cancelled ones free their slot).
 * With a plan: its WhatsApp schedule cap; emails stay unlimited. Owners are unlimited.
 */
/** Los seguimientos automáticos no cuentan contra los programados del plan (sí contra los cupos mensuales de WhatsApp y correo). Sin la migración no hay filas followup: se cuenta todo. */
async function countManualRows(userId: string, filter: string) {
  try {
    return await countRows(userId, `${filter} && kind != "followup"`);
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 400) return countRows(userId, filter);
    throw error;
  }
}

export async function schedulesLeft(userId: string, channel: ScheduledChannel | "any" = "any") {
  const [user, limits] = await Promise.all([pocketBaseFetch<{ role?: string }>(`/api/collections/users/records/${encodeURIComponent(userId)}?fields=role`), getPlanLimits(userId)]);
  if (user.role === "owner") return Infinity;
  const since = `status != "cancelled" && created >= ${quote(pbDate(monthStartIso()))}`;
  if (!limits.hasPlan) return Math.max(0, limits.scheduledMonthly - await countManualRows(userId, since));
  if (channel !== "whatsapp") return Infinity;
  return Math.max(0, limits.scheduledMonthly - await countManualRows(userId, `channel = "whatsapp" && ${since}`));
}

/** [start, end) ISO de un día de Buenos Aires (UTC-3 fijo) y del mes que contiene a `ms`. */
const dayWindow = (day: string) => [`${day}T03:00:00.000Z`, new Date(Date.parse(`${day}T03:00:00.000Z`) + 86_400_000).toISOString()] as const;
const monthWindow = (ms: number) => { const start = monthStartIso(ms); return [start, monthStartIso(Date.parse(start) + 32 * 86_400_000)] as const; };

/**
 * Topes del dueño para este vendedor al programar (diario y mensual del canal): lo ya enviado en ese periodo (solo si el periodo es el actual)
 * más lo programado pendiente de ese mismo periodo más lo nuevo no puede pasar el tope. El dueño no tiene topes por vendedor; el tope por cuenta
 * y el de cada día se vuelven a validar al despachar (reserveSend).
 */
async function assertSellerSchedule(userId: string, actorId: string | undefined, channel: ScheduledChannel, count: number, sendAt: string, businessId?: string) {
  if (!actorId || actorId === userId) return;
  const sendChannel = channel === "whatsapp" ? "whatsapp" : "email";
  const { caps, usage } = await peekSendCaps({ channel: sendChannel, account: { userId: actorId, personal: true }, actorId, ownerId: userId, businessId });
  if (!caps.sellerDaily && !caps.sellerMonthly) return;
  const at = Date.parse(sendAt);
  const pending = (window: readonly [string, string]) => countRows(userId, `sender = ${quote(actorId)} && channel = ${quote(channel)} && (status = "scheduled" || status = "sending") && send_at >= ${quote(pbDate(window[0]))} && send_at < ${quote(pbDate(window[1]))}`);
  const checks: [SendCapKind, number, number, boolean, readonly [string, string]][] = [
    ["seller_daily", caps.sellerDaily, usage.sellerToday, buenosAiresDay(new Date(at)) === buenosAiresDay(), dayWindow(buenosAiresDay(new Date(at)))],
    ["seller_monthly", caps.sellerMonthly, usage.sellerMonth, monthStartIso(at) === monthStartIso(), monthWindow(at)],
  ];
  for (const [kind, cap, used, current, window] of checks) {
    if (cap > 0 && (current ? used : 0) + await pending(window) + count > cap) throw new ScheduleError(sendCapCode(sendChannel, kind));
  }
}

/** Both caps for `count` new rows. ponytail: check-then-insert; two concurrent schedules can overshoot by one batch. */
async function assertCanSchedule(userId: string, channel: ScheduledChannel, count: number, businessId?: string, seller?: { actorId?: string; sendAt: string }) {
  if (count > await schedulesLeft(userId, channel)) throw new ScheduleError("schedule_limit");
  if (channel === "whatsapp" && count > (await whatsAppMonthlyUsage(userId, businessId)).remaining) throw new ScheduleError("whatsapp_monthly_limit");
  if (seller) await assertSellerSchedule(userId, seller.actorId, channel, count, seller.sendAt, businessId);
}

const cleanText = (value: unknown, max: number) => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : "");

/** Rows of a confirmed send card (after edits / batch review). */
function rowsOf(payload: PendingPayload): { channel: ScheduledChannel; leadId: string; leadName: string; recipient: string; subject: string; body: string }[] {
  if (payload.kind === "send_email") {
    const extra = payload.extra ?? {};
    return [{ channel: "email", leadId: payload.leadId, leadName: payload.leadName, recipient: String(extra.to ?? ""), subject: String(extra.subject ?? ""), body: String(extra.body ?? "") }];
  }
  if (payload.kind === "send_email_batch") return (payload.rows ?? []).map((row) => ({ channel: "email", leadId: row.leadId, leadName: row.leadName, recipient: row.to, subject: row.subject, body: row.body }));
  if (payload.kind === "send_whatsapp_batch") return (payload.rows ?? []).map((row) => ({ channel: "whatsapp", leadId: row.leadId, leadName: row.leadName, recipient: row.phone, subject: "", body: row.text }));
  return [];
}

async function findByCardRef(userId: string, cardRef: string) {
  const params = new URLSearchParams({ filter: `user = ${quote(userId)} && card_ref = ${quote(cardRef)}`, fields: "id", perPage: "1", skipTotal: "1" });
  return (await pocketBaseFetch<{ items: { id: string }[] }>(`${RECORDS}?${params}`)).items[0] ?? null;
}

/**
 * Business of each lead (its batch's), in one query and only for the user's own leads. Leads whose batch has no business
 * (rows from before the migration, or the field not applied yet) are left out: the caller falls back to the active business.
 */
async function leadBusinesses(userId: string, leadIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(leadIds.filter((id) => ID.test(id)))].slice(0, 100);
  const found = new Map<string, string>();
  if (!ids.length) return found;
  const params = new URLSearchParams({
    filter: `batch.user = ${quote(userId)} && (${ids.map((id) => `id = ${quote(id)}`).join(" || ")})`,
    expand: "batch",
    fields: "id,expand.batch.business",
    perPage: String(ids.length),
    skipTotal: "1",
  });
  try {
    const result = await pocketBaseFetch<{ items: { id: string; expand?: { batch?: { business?: unknown } } }[] }>(`/api/collections/leads/records?${params}`);
    for (const item of result.items) {
      const business = cleanBusinessId(item.expand?.batch?.business);
      if (business) found.set(item.id, business);
    }
  } catch (error) {
    // 400 = the filter/expand does not resolve yet (migration pending): active business. Anything else must not guess a business.
    if (!(error instanceof PocketBaseRequestError && error.status === 400)) throw error;
  }
  return found;
}

/**
 * Schedules a confirmed send card. Idempotent per card and lead (unique card_ref), so a replayed confirm schedules nothing new.
 * `userId` = DUEÑO del negocio (las filas y el cupo son suyos); `opts.businessId` = negocio del request, para leads sin negocio propio.
 * `opts.sender` = quien confirmó (puede ser un vendedor): al despachar, el envío sale por SU cuenta resuelta entonces, no por una fijada hoy.
 */
export async function scheduleFromCard(userId: string, payload: PendingPayload, sendAt: string, opts: { businessId?: string; sender?: string } = {}) {
  let scheduled = 0;
  let replayed = 0;
  const rows = rowsOf(payload);
  // Each row goes out through its own lead's business; the active one only covers leads without business data yet.
  const ofLead = rows.length ? await leadBusinesses(userId, rows.map((row) => row.leadId)) : new Map<string, string>();
  const active = rows.some((row) => !ofLead.has(row.leadId)) ? (opts.businessId ?? await getActiveBusinessId(userId)) : "";
  const businessOf = (leadId: string) => ofLead.get(leadId) || active;
  if (rows.length) await assertCanSchedule(userId, rows[0].channel, rows.length, businessOf(rows[0].leadId) || undefined, { actorId: opts.sender, sendAt });
  for (const row of rows) {
    if (!ID.test(row.leadId) || !row.recipient || !row.body) continue;
    const business = businessOf(row.leadId);
    const cardRef = createHash("sha256").update(`${payload.iat}:${payload.kind}:${row.leadId}`).digest("hex").slice(0, 40);
    try {
      await pocketBaseFetch(RECORDS, {
        method: "POST",
        body: JSON.stringify({ user: userId, ...(business ? { business } : {}), ...(opts.sender && ID.test(opts.sender) && opts.sender !== userId ? { sender: opts.sender } : {}), channel: row.channel, lead_id: row.leadId, lead_name: row.leadName.slice(0, 300), recipient: row.recipient, subject: row.subject, body: row.body, send_at: pbDate(sendAt), status: "scheduled", card_ref: cardRef }),
      });
      scheduled++;
    } catch (error) {
      if (await findByCardRef(userId, cardRef).catch(() => null)) replayed++;
      else throw error;
    }
  }
  return { scheduled, replayed };
}

/**
 * Manual "Nuevo programado" from the Programados modal. The recipient comes from the user's own lead (email, or its
 * WhatsApp number), never from the client, so a schedule can only target the user's leads.
 */
export async function createScheduled(scope: BusinessScope, input: { channel?: unknown; leadId?: unknown; sendAt?: unknown; subject?: unknown; body?: unknown }): Promise<ScheduledMessage> {
  // Las filas, las conexiones y los cupos son del dueño del negocio; el lead se busca con el scope (un vendedor solo ve los suyos).
  const userId = scope.userId;
  const channel = input.channel === "email" || input.channel === "whatsapp" ? input.channel : null;
  const leadId = typeof input.leadId === "string" && ID.test(input.leadId) ? input.leadId : "";
  if (!channel || !leadId) throw new ScheduleError("invalid");
  const sendAt = parseSendAt(input.sendAt);
  if (!sendAt) throw new ScheduleError("invalid_send_at");
  const body = cleanText(input.body, channel === "email" ? EMAIL_BODY_MAX : WHATSAPP_TEXT_MAX);
  const subject = channel === "email" ? cleanText(input.subject, SUBJECT_MAX) : "";
  if (!body || (channel === "email" && !subject)) throw new ScheduleError("invalid");
  const lead = await getUserLead(scope, leadId);
  if (!lead) throw new ScheduleError("not_found");
  const recipient = channel === "email" ? (await getLeadPainBrief(scope, leadId))?.email ?? "" : await getLeadWhatsApp(userId, leadId);
  if (!recipient || (channel === "email" && !isValidEmail(recipient))) throw new ScheduleError("recipient_missing");
  // The lead's own business (its batch); the active one only for leads without business data yet. Resolved here, never from the client.
  const business = lead.businessId || scope.businessId;
  // Cuenta de quien programa: la del negocio solo si el dueño la habilitó para vendedores; si no, la suya.
  if (!(await canSendVia(channel, { actorId: scope.actorId ?? userId, ownerId: userId, businessId: business || undefined }).catch(() => false))) throw new ScheduleError(channel === "email" ? "needs_gmail" : "needs_whatsapp");
  await assertCanSchedule(userId, channel, 1, business || undefined, { actorId: scope.actorId, sendAt });
  const row = await pocketBaseFetch<Row>(RECORDS, {
    method: "POST",
    body: JSON.stringify({ user: userId, ...(business ? { business } : {}), ...(scope.actorId && scope.actorId !== userId ? { sender: scope.actorId } : {}), channel, lead_id: lead.id, lead_name: lead.name.slice(0, 300), recipient, subject, body, send_at: pbDate(sendAt), status: "scheduled", card_ref: `manual:${randomUUID()}` }),
  });
  logTeamActivity(scope, "message_scheduled", { targetType: "lead", targetId: lead.id, meta: { channel, scheduledId: row.id, sendAt } });
  return toMessage(row);
}

/** Pending, failed and recent (14 days) scheduled messages of the user (of one business with a scope), soonest first. */
export async function listScheduled(owner: Owner): Promise<ScheduledMessage[]> {
  const since = pbDate(new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString());
  // Las filas cuelgan del dueño y del negocio (sin relación a lead): el filtro es de nivel negocio para todos los roles
  // y a quien no ve todos los leads (vendedor) se le dejan solo los mensajes de sus leads, abajo.
  const level: Owner = typeof owner === "string" ? owner : { userId: owner.userId, businessId: owner.businessId };
  // f.contact = user + business (user only when `owner` is a plain userId); falls back to the user filter until the migration is applied.
  const items = await withScope(level, (f) => pocketBaseFetch<{ items: Row[] }>(`${RECORDS}?${new URLSearchParams({
    filter: `${f.contact} && (status = "scheduled" || status = "sending" || status = "queued" || status = "delivered" || status = "failed" || send_at >= ${quote(since)})`,
    sort: "send_at",
    perPage: "200",
    skipTotal: "1",
  })}`));
  const messages = items.items.map(toMessage);
  if (typeof owner === "string" || !seesOnlyOwnLeads(owner)) return messages;
  const visible = await visibleLeadIds(owner, messages.map((message) => message.leadId));
  return messages.filter((message) => visible.has(message.leadId));
}

/** Vendedor: sin leads_all solo ve lo que cuelga de los lotes que creó. */
const seesOnlyOwnLeads = (scope: BusinessScope) => Boolean(scope.role) && !can(scope.role, "leads_all");

/** Ids (de los pedidos) de leads que el scope puede ver; una consulta por cada 80 ids. */
async function visibleLeadIds(scope: BusinessScope, leadIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(leadIds.filter((id) => ID.test(id)))];
  const visible = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const found = await withScope(scope, (f) => pocketBaseFetch<{ items: { id: string }[] }>(`/api/collections/leads/records?${new URLSearchParams({
      filter: `${f.lead} && (${part.map((id) => `id = ${quote(id)}`).join(" || ")})`, fields: "id", perPage: String(part.length), skipTotal: "1",
    })}`));
    for (const item of found.items) visible.add(item.id);
  }
  return visible;
}

/** `userId` = dueño (las filas son suyas). Con `actor`, un vendedor solo toca mensajes de sus propios leads. */
async function getOwnRow(userId: string, id: string, actor?: BusinessScope) {
  if (!ID.test(id)) throw new ScheduleError("not_found");
  const row = await pocketBaseFetch<Row>(`${RECORDS}/${encodeURIComponent(id)}`).catch(() => null);
  if (!row || row.user !== userId) throw new ScheduleError("not_found");
  // Con actor, solo los mensajes del negocio activo (no los de otro negocio del mismo dueño).
  if (actor && cleanBusinessId(row.business) !== (actor.businessId || "")) throw new ScheduleError("not_found");
  if (actor && seesOnlyOwnLeads(actor) && !(await visibleLeadIds(actor, [row.lead_id])).has(row.lead_id)) throw new ScheduleError("not_found");
  return row;
}

/** Cancel, or reschedule / edit (also retries a failed one). Only rows not sent yet. */
export async function updateScheduled(userId: string, id: string, input: { action?: unknown; sendAt?: unknown; subject?: unknown; body?: unknown }, actor?: BusinessScope): Promise<ScheduledMessage> {
  const row = await getOwnRow(userId, id, actor);
  if (row.status !== "scheduled" && row.status !== "failed") throw new ScheduleError("not_editable");
  const cancelling = input.action === "cancel";
  const sendAt = cancelling ? "" : parseSendAt(input.sendAt);
  const body = cancelling ? "" : cleanText(input.body, row.channel === "email" ? EMAIL_BODY_MAX : WHATSAPP_TEXT_MAX);
  const subject = cancelling || row.channel !== "email" ? "" : cleanText(input.subject, SUBJECT_MAX);
  if (!cancelling) {
    if (!sendAt) throw new ScheduleError("invalid_send_at");
    if (!body || (row.channel === "email" && !subject)) throw new ScheduleError("invalid");
  }
  // Conditional write: PocketBase cannot PATCH "only if status = ..." so the state is re-read right before writing.
  // The dispatcher also re-reads before claiming a row, so an edit that wins this window is what gets sent.
  // (ponytail: not a DB-level compare-and-set; the remaining window is the gap between this read and the PATCH.)
  const fresh = await pocketBaseFetch<Row>(`${RECORDS}/${row.id}`).catch(() => null);
  if (!fresh || (fresh.status !== "scheduled" && fresh.status !== "failed")) throw new ScheduleError("not_editable");
  if (cancelling) {
    const cancelled = toMessage(await pocketBaseFetch<Row>(`${RECORDS}/${row.id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }));
    if (actor) logTeamActivity(actor, "message_scheduled", { targetType: "lead", targetId: row.lead_id, meta: { channel: row.channel, scheduledId: row.id, cancelled: true } });
    return cancelled;
  }
  const updated = toMessage(await pocketBaseFetch<Row>(`${RECORDS}/${row.id}`, {
    method: "PATCH",
    body: JSON.stringify({ send_at: pbDate(sendAt as string), subject, body, status: "scheduled", error: "" }),
  }));
  if (actor) logTeamActivity(actor, "message_scheduled", { targetType: "lead", targetId: row.lead_id, meta: { channel: row.channel, scheduledId: row.id, rescheduled: true } });
  return updated;
}

const patchRow = (id: string, data: Record<string, unknown>) => pocketBaseFetch(`${RECORDS}/${id}`, { method: "PATCH", body: JSON.stringify(data) });

/** Encode the PocketBase row id into the worker's 40-hex ref so callbacks can settle the right schedule without a schema field. */
function scheduledWhatsAppRef(rowId: string) {
  if (!ID.test(rowId)) throw new ScheduleError("not_found");
  return `${Buffer.from(rowId, "utf8").toString("hex")}${createHash("sha256").update(`scheduled:${rowId}`).digest("hex").slice(0, 10)}`;
}

function scheduledIdFromWhatsAppRef(ref: string) {
  if (!/^[a-f0-9]{40}$/.test(ref)) return null;
  const rowId = Buffer.from(ref.slice(0, 30), "hex").toString("utf8");
  return ID.test(rowId) && scheduledWhatsAppRef(rowId) === ref ? rowId : null;
}

/** Worker callbacks are the only source of truth for when a queued WhatsApp message was actually sent. */
export async function settleScheduledWhatsApp(userId: string, ref: string, outcome: "sent" | "failed", at: string) {
  const id = scheduledIdFromWhatsAppRef(ref);
  if (!id) return false;
  const row = await pocketBaseFetch<Row>(`${RECORDS}/${encodeURIComponent(id)}`).catch(() => null);
  if (!row || row.user !== userId || row.channel !== "whatsapp" || row.status !== "queued") return false;
  await patchRow(id, outcome === "sent"
    ? { status: "delivered", sent_at: pbDate(at), error: "" }
    : { status: "failed", error: "send_failed" });
  return true;
}

/**
 * Seguimiento automático: justo antes de enviar se vuelve a chequear (regla encendida, tope del plan de hoy, lead sin responder, cerrado ni archivado,
 * dentro de los 7 días del primer contacto). Si algo lo frena la fila se cancela con el motivo; si el chequeo falla se reintenta en la próxima pasada.
 */
async function gateFollowup(row: Row): Promise<"go" | "cancelled" | "retry"> {
  try {
    const reason = await followupBlock(row);
    if (!reason) return "go";
    await patchRow(row.id, { status: "cancelled", error: reason });
    return "cancelled";
  } catch {
    await patchRow(row.id, { status: "scheduled" }).catch(() => undefined);
    return "retry";
  }
}

async function sendRow(row: Row): Promise<"sent" | "queued" | "failed" | "retry" | "cancelled"> {
  if (row.kind === "followup") {
    const gate = await gateFollowup(row);
    if (gate !== "go") return gate;
  }
  // Always the row's own business, never the active one; rows without it (older data) keep sending through the active business.
  const business = cleanBusinessId(row.business) || undefined;
  // Quien programó (un vendedor) envía por su cuenta resuelta AHORA: el toggle del dueño y las conexiones se vuelven a validar al despachar.
  const actorId = cleanBusinessId(row.sender) || row.user;
  if (row.channel === "email") {
    const account = await resolveSendAccount("email", { actorId, ownerId: row.user, businessId: business });
    if (!account) { await patchRow(row.id, { status: "failed", error: "needs_gmail" }); return "failed"; }
    // Topes del dueño (por cuenta y por vendedor): se validan al despachar, no solo al programar (el envío puede caer otro día).
    const caps = await reserveSend({ channel: "email", account, actorId, ownerId: row.user, businessId: business }, 1);
    if (!caps.granted) { await patchRow(row.id, { status: "failed", error: caps.code ?? "gmail_daily_limit" }); return "failed"; }
    const quota = await reserveGmailDailyUsage(row.user, 1);
    if (!quota.granted) { await caps.settle(0); await patchRow(row.id, { status: "failed", error: "gmail_daily_limit" }); return "failed"; }
    try {
      await sendGmail(account.userId, { to: row.recipient, subject: row.subject ?? "", text: row.body }, account.businessId, account.personal);
    } catch (error) {
      await quota.settle(0).catch(() => undefined);
      await caps.settle(0);
      await patchRow(row.id, { status: "failed", error: error instanceof GmailNotConnectedError ? "needs_gmail" : "send_failed" });
      return "failed";
    }
    await patchRow(row.id, { status: "sent", sent_at: pbDate(new Date().toISOString()), error: "" });
    await recordLeadContact(row.user, { leadId: row.lead_id, channel: "email", message: emailLog(row.subject ?? "", row.body), contactedAt: new Date().toISOString() }, { businessId: business, ...accountTag(account), author: actorId }).catch(() => undefined);
    return "sent";
  }
  // WhatsApp: handed to the worker queue (spaced, monthly cap of the plan); the worker's "sent" callback logs the contact.
  let reservation: Awaited<ReturnType<typeof reserveSend>> | null = null;
  let queued = 0;
  try {
    const account = await resolveSendAccount("whatsapp", { actorId, ownerId: row.user, businessId: business });
    if (!account) throw new WhatsAppNotConnectedError();
    // Topes del dueño (por número y por vendedor): se validan al despachar, no solo al programar (el envío puede caer otro día).
    reservation = await reserveSend({ channel: "whatsapp", account, actorId, ownerId: row.user, businessId: business }, 1);
    if (!reservation.granted) { await patchRow(row.id, { status: "failed", error: reservation.code ?? "send_failed" }); return "failed"; }
    const ref = scheduledWhatsAppRef(row.id);
    const result = await enqueueWhatsApp(account.userId, [{ ref, leadId: row.lead_id, phone: row.recipient, text: row.body }], account.businessId, ownWhatsApp(account));
    if (result.invalid.length) { await patchRow(row.id, { status: "failed", error: "invalid_number" }); return "failed"; }
    if (result.queued.includes(ref)) {
      await patchRow(row.id, { status: "queued", error: "" });
      queued = 1;
      return "queued";
    }
    if (result.duplicates.includes(ref)) {
      const state = await getWhatsAppMessageStatus(account.userId, ref, account.businessId, ownWhatsApp(account));
      if (state.status === "sent") {
        await patchRow(row.id, { status: "delivered", sent_at: pbDate(new Date().toISOString()), error: "" });
        return "sent";
      }
      if (state.status === "queued") {
        await patchRow(row.id, { status: "queued", error: "" });
        return "queued";
      }
      if (state.status === "failed") {
        await patchRow(row.id, { status: "failed", error: "send_failed" });
        return "failed";
      }
      throw new Error("whatsapp_status_unknown");
    }
    throw new Error("whatsapp_not_accepted");
  } catch (error) {
    if (error instanceof WhatsAppNotConnectedError) { await patchRow(row.id, { status: "failed", error: "needs_whatsapp" }); return "failed"; }
    // Worker hiccup: back to the queue for the next tick.
    await patchRow(row.id, { status: "scheduled" });
    return "retry";
  } finally {
    await reservation?.settle(queued);
  }
}

const gmailAccount = (row: Pick<Row, "user" | "business">) => `${row.user}:${cleanBusinessId(row.business)}`;

/**
 * Picks up to `limit` rows to send from due-row pages (oldest first): every WhatsApp row, and the first email of each Gmail account
 * (an account is a business of a user; later ones wait for the next tick and count as `deferred`). Stops at `limit`, a short page or `maxPages`.
 */
export async function collectDue<T extends Pick<Row, "user" | "business" | "channel">>(readPage: (page: number) => Promise<T[]>, limit: number, maxPages: number): Promise<{ picked: T[]; deferred: number }> {
  const picked: T[] = [];
  const accounts = new Set<string>();
  let deferred = 0;
  for (let page = 1; page <= maxPages && picked.length < limit; page++) {
    const items = await readPage(page);
    for (const row of items) {
      if (picked.length >= limit) break;
      if (row.channel === "email") {
        const account = gmailAccount(row);
        if (accounts.has(account)) { deferred++; continue; }
        accounts.add(account);
      }
      picked.push(row);
    }
    if (items.length < limit) break;
  }
  return { picked, deferred };
}

/**
 * Sends the due rows. Runs one at a time: the worker awaits each call before scheduling the next minute
 * (ponytail: no row lock; a second concurrent dispatcher could double-send — add a claim field if that ever runs).
 * At most one email per user and business (Gmail account) per tick, so a scheduled batch goes out about a minute apart.
 * Each row sends through its own business (`business`), never the active one.
 */
export async function dispatchDue(deadline: number, now = Date.now()) {
  const stale = new URLSearchParams({ filter: `status = "sending" && updated < ${quote(pbDate(new Date(now - STALE_SENDING_MS).toISOString()))}`, fields: "id", perPage: "50", skipTotal: "1" });
  for (const row of (await pocketBaseFetch<{ items: { id: string }[] }>(`${RECORDS}?${stale}`)).items) await patchRow(row.id, { status: "failed", error: "interrupted" }).catch(() => undefined);

  const dueFilter = `status = "scheduled" && send_at <= ${quote(pbDate(new Date(now).toISOString()))}`;
  const counts = { sent: 0, queued: 0, failed: 0, retry: 0, deferred: 0, cancelled: 0 };
  // Pages until DUE_BATCH eligible rows: an account with many due emails (one per tick) must not fill the page and hold back the others.
  const { picked, deferred } = await collectDue(async (page) => (await pocketBaseFetch<{ items: Row[] }>(`${RECORDS}?${new URLSearchParams({ filter: dueFilter, sort: "send_at", page: String(page), perPage: String(DUE_BATCH), skipTotal: "1" })}`)).items, DUE_BATCH, DUE_MAX_PAGES);
  counts.deferred = deferred;
  for (const listed of picked) {
    if (Date.now() > deadline) break;
    // Re-read before claiming: an edit or cancel since the list must win over the listed copy (and its body is what goes out).
    const row = await pocketBaseFetch<Row>(`${RECORDS}/${listed.id}`).catch(() => null);
    if (!row || row.status !== "scheduled" || new Date(row.send_at.replace(" ", "T")).getTime() > now) continue;
    await patchRow(row.id, { status: "sending" });
    try {
      counts[await sendRow(row)]++;
    } catch (error) {
      console.error("Scheduled send failed", error instanceof Error ? error.name : "unknown");
      await patchRow(row.id, { status: "failed", error: "send_failed" }).catch(() => undefined);
      counts.failed++;
    }
  }
  return counts;
}
