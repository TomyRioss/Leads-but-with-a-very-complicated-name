import { applyPendingChange, StaleChangeError, verifyPendingChange } from "@/lib/server/lead-suite-agent";
import { sendBusinessId, withBatchReview, withGoogleEdits, withKeywordSubset } from "@/lib/server/leadtita-tools";
import { GmailNotConnectedError, GmailQuotaError, GmailValidationError } from "@/lib/server/google-gmail";
import { WhatsAppNotConnectedError, WhatsAppUnavailableError } from "@/lib/server/whatsapp";
import { SendCapError } from "@/lib/server/send-caps";
import { isSendCapCode } from "@/lib/send-caps";
import { CreditOperationBusyError, InsufficientCreditsError, MemberCapExceededError } from "@/lib/server/credits";
import { parseSendAt, SCHEDULABLE_KINDS, ScheduleError, scheduleFromCard, whatsAppMonthlyUsage } from "@/lib/server/scheduled-messages";
import { canSendVia, contextOfScope } from "@/lib/server/teams/send-accounts";
import { getTranslator } from "@/lib/server/locale";
import { uiError } from "@/lib/server/public-error";
import { markLeadtitaDraftsSent } from "@/lib/server/leadtita-drafts";
import { scopeForBusiness } from "@/lib/server/teams/access";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import type { BusinessScope } from "@/lib/business-scope";

import { ALWAYS_REVIEW, skipNeedsCard } from "@/lib/leadtita-trust";

export type ConfirmInput = { token: unknown; keywords?: unknown; edits?: unknown; review?: unknown; sendAt?: unknown; auto?: unknown };
/** `error` set = final message; otherwise the caller shows its generic text (invalidRequestBody for 400s without a code other than "invalid"). */
export type ConfirmOutcome =
  | { ok: true; result: unknown }
  | { ok: false; status: number; code?: string; error?: string; extra?: Record<string, number> };

/**
 * Scope del envío: negocio por el que sale (el del lead de la tarjeta) con su dueño, que es quien tiene las conexiones de
 * WhatsApp / Gmail, los cupos y las filas de "Programados". Cae al scope activo del usuario si no hay negocio.
 */
async function sendScope(userId: string, businessId: string | undefined): Promise<BusinessScope> {
  return (businessId ? await scopeForBusiness(userId, businessId).catch(() => null) : null) ?? await resolveBusinessScope(userId);
}

type CardPayload = { kind: string; leadId: string; rows?: Record<string, string>[] };
/** Negocio y scope del envío de una tarjeta (el del lead de su primer mensaje), resueltos una sola vez por confirmación. */
async function cardSend(userId: string, payload: CardPayload): Promise<{ businessId: string | undefined; scope: BusinessScope }> {
  const businessId = await sendBusinessId(userId, payload.kind === "send_email" ? payload.leadId : payload.rows?.[0]?.leadId);
  return { businessId, scope: await sendScope(userId, businessId) };
}

/** Actividad de un envío ya confirmado: una fila por tarjeta con cuántos mensajes salieron (nunca el texto). */
function logSend(scope: BusinessScope, payload: CardPayload, result: unknown) {
  const summary = ((result ?? {}) as { summary?: { queued?: number; delivered?: number; scheduled?: number } }).summary ?? {};
  const whatsapp = payload.kind === "send_whatsapp_batch";
  const count = Number(whatsapp ? summary.queued : summary.delivered) || 0;
  if (!count) return;
  const leadId = payload.kind === "send_email" ? payload.leadId : payload.rows?.length === 1 ? payload.rows[0].leadId ?? "" : "";
  logTeamActivity(scope, whatsapp ? "message_sent_whatsapp" : "message_sent_email", { targetType: leadId ? "lead" : "card", targetId: leadId, meta: { count } });
}

const fail = (status: number, code?: string, extra?: Record<string, number>): ConfirmOutcome => ({ ok: false, status, ...(code ? { code } : {}), ...(extra ? { extra } : {}) });

/**
 * Executes a change the user confirmed. The signed token is the only input; it is re-verified and re-validated here.
 * Stateless token, but single effect: applyPendingChange dedupes creations/searches and checks the signed record hash on edits.
 */
export async function confirmPendingChange(user: { id: string; credits: number }, input: ConfirmInput, opts: { locale: "es" | "en" }): Promise<ConfirmOutcome> {
  const verified = verifyPendingChange(input.token, user.id);
  // Optional edited keyword list: must be a non-empty subset of the signed keywords.
  // Optional card edits (email draft, meeting time): re-validated; only for email/meeting cards.
  const withKeywords = verified ? withKeywordSubset(verified, input.keywords) : null;
  // Optional batch review (recipients kept + edited messages): a subset of the signed rows only.
  const withEdits = withKeywords ? withGoogleEdits(withKeywords, input.edits) : null;
  const payload = withEdits ? withBatchReview(withEdits, input.review) : null;
  if (!payload) return fail(400);
  // Batch sends always need the review card. `autoAllowed: false` is signed into the token when the turn consumed untrusted
  // content (leads, web, links, MCP results): no automatic run, in any permission mode.
  if (input.auto !== undefined && (ALWAYS_REVIEW.has(payload.kind) || payload.autoAllowed === false)) return fail(409, "needs_confirmation");
  // "Omitir" permission: sends, deletions, imports and the like, actions above 30% of the balance or above the absolute cap fall back to the Yes/No card.
  if (input.auto === "skip" && skipNeedsCard(payload.kind, Number(payload.extra?.credits ?? 0), user.credits)) {
    return fail(409, "needs_confirmation");
  }

  // "Programar": the confirmed card is stored in "Programados" and sent at sendAt by the dispatcher instead of now.
  if (input.sendAt !== undefined) {
    const when = parseSendAt(input.sendAt);
    if (!SCHEDULABLE_KINDS.has(payload.kind) || !when) return fail(400, "invalid_send_at");
    try {
      const whatsapp = payload.kind === "send_whatsapp_batch";
      // Mismo negocio que el envío (el del lead de la tarjeta), no el activo de ahora.
      const { businessId, scope } = await cardSend(user.id, payload);
      // Cupo y filas programadas son del dueño del negocio; la cuenta de envío es la de quien confirma (negocio solo si el dueño la habilitó para vendedores).
      if (!(await canSendVia(whatsapp ? "whatsapp" : "email", contextOfScope(scope, businessId)).catch(() => false))) return fail(409, whatsapp ? "needs_whatsapp" : "needs_gmail");
      const { scheduled, replayed } = await scheduleFromCard(scope.userId, payload, when, { businessId: scope.businessId || undefined, sender: user.id });
      if (scheduled > 0) logTeamActivity(scope, "message_scheduled", { targetType: payload.kind === "send_email" ? "lead" : "card", targetId: payload.kind === "send_email" ? payload.leadId : "", meta: { channel: whatsapp ? "whatsapp" : "email", count: scheduled, sendAt: when } });
      // The card's Leadtita drafts are now owned by "Programados" (the dispatcher sends them): mark them sent so they
      // aren't sent a second time from /propuestas.
      if (scheduled > 0 || replayed > 0) {
        // Final text (card edits / review included) so the proposal keeps what goes out.
        const extra = payload.extra ?? {};
        const sent = [
          ...(typeof extra.proposalId === "string" ? [{ id: extra.proposalId, subject: String(extra.subject ?? ""), body: String(extra.body ?? "") }] : []),
          ...(payload.rows ?? []).flatMap((row) => (row.proposalId ? [{ id: row.proposalId, subject: row.subject, body: row.body ?? row.text }] : [])),
        ];
        // Los borradores cuelgan del dueño del negocio (así los guardó Leadtita), no de quien confirma.
        await markLeadtitaDraftsSent(scope.userId, sent);
      }
      return { ok: true, result: { kind: payload.kind, leadName: payload.leadName, summary: { scheduled, sendAt: when, ...(replayed && !scheduled ? { replayed: true } : {}) } } };
    } catch (error) {
      if (error instanceof ScheduleError && (error.code === "schedule_limit" || error.code === "whatsapp_monthly_limit" || isSendCapCode(error.code))) return fail(429, error.code);
      console.error("Lead Suite schedule failed", error instanceof Error ? error.name : "unknown");
      return fail(503);
    }
  }

  // WhatsApp quota is monthly and already counts queued + scheduled messages: refuse a batch that doesn't fit.
  const sending = SCHEDULABLE_KINDS.has(payload.kind) ? await cardSend(user.id, payload).catch(() => null) : null;
  if (payload.kind === "send_whatsapp_batch" && sending) {
    // El cupo mensual de WhatsApp es del plan del dueño del negocio.
    const quota = await whatsAppMonthlyUsage(sending.scope.userId, sending.businessId).catch(() => null);
    if (quota && (payload.rows?.length ?? 0) > quota.remaining) return fail(429, "whatsapp_monthly_limit", { remaining: quota.remaining });
  }

  try {
    const result = await applyPendingChange(user.id, payload, { locale: opts.locale });
    if (sending) logSend(sending.scope, payload, result);
    return { ok: true, result };
  } catch (error) {
    if (error instanceof StaleChangeError) return { ok: false, status: 409, code: "stale", error: error.message };
    if (error instanceof GmailNotConnectedError) return fail(409, "needs_gmail");
    if (error instanceof WhatsAppNotConnectedError) return fail(409, "needs_whatsapp");
    if (error instanceof WhatsAppUnavailableError) {
      console.error("Lead Suite confirm: WhatsApp worker", error.message);
      return fail(503, "whatsapp_unavailable");
    }
    if (error instanceof InsufficientCreditsError) return fail(402, "no_credits", { available: error.available, required: error.required });
    if (error instanceof CreditOperationBusyError) return fail(409, "credit_busy");
    if (error instanceof MemberCapExceededError) return fail(409, "member_cap_exceeded");
    // Tope que fijó el dueño del negocio (por cuenta o por vendedor): el código dice cuál fue.
    if (error instanceof SendCapError) return fail(429, error.code);
    if (error instanceof GmailQuotaError) return fail(429, "gmail_quota");
    if (error instanceof GmailValidationError) return fail(400, "invalid");
    console.error("Lead Suite confirm failed", error);
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, status: 502, error: uiError(detail, getTranslator(opts.locale, "Errors")("generic")) };
  }
}
