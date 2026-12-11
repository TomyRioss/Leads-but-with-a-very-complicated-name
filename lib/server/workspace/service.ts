import "server-only";
import { createHash } from "node:crypto";
import type { AppUser } from "@/lib/server/auth";
import type { ApiResult } from "@/lib/server/api-result";
import type { Locale } from "@/lib/server/locale";
import type { Business, Proposal } from "@/lib/workspace/types";
import { runBusinessSearch } from "@/lib/server/business-search";
import { activateLatestBusiness, getActiveBusinessId } from "@/lib/server/workspace/active";
import { accountTag, ownWhatsApp, resolveSendAccount } from "@/lib/server/teams/send-accounts";
import { reserveSend } from "@/lib/server/send-caps";
import { isSendCapCode } from "@/lib/send-caps";
import { GmailNotConnectedError, GmailQuotaError, isValidEmail, sendGmail } from "@/lib/server/google-gmail";
import { reserveGmailDailyUsage } from "@/lib/server/gmail-daily-usage";
import { recordLeadContact } from "@/lib/server/lead-suite";
import { whatsAppMonthlyUsage } from "@/lib/server/scheduled-messages";
import { enqueueWhatsApp, getLeadWhatsApp, getWhatsAppMessageStatus, isWhatsAppConfigured, stopBusinessWhatsAppSession, whatsAppDigits, WhatsAppNotConnectedError } from "@/lib/server/whatsapp";
import { isEditableStatus, isoToPb, isRecordId, parseProposalPatch, parseSearchCount, searchKeywords } from "@/lib/server/workspace/mapping";
import { requirePermission, resolveAccess } from "@/lib/server/teams/access";
import { appendCampaignBatch, businessSoftDeleteReady, claimProposalSend, deactivateBusiness, getBusiness, getCampaign, getLeadEmail, getProposal, leadInBusiness, listOwnedBusinesses, patchProposal, reactivateBusiness, releaseProposalClaim, SoftDeleteUnavailableError, updateBusiness } from "@/lib/server/workspace/repository";

// Casos de uso de "Mis campañas / Mis propuestas" que coordinan otros módulos (búsqueda, Gmail, WhatsApp).

export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; code: string };
const fail = (status: number, code: string): { ok: false; status: number; code: string } => ({ ok: false, status, code });

/** "Buscar más leads" de una campaña: misma búsqueda (y cobro) que /api/search con keywords + país del negocio. */
export async function searchCampaignLeads(user: Pick<AppUser, "id">, campaignId: string, rawBody: unknown, locale: Locale): Promise<ApiResult> {
  if (!isRecordId(campaignId)) return { status: 404, body: { error: "not_found" } };
  const count = parseSearchCount(rawBody && typeof rawBody === "object" ? (rawBody as { count?: unknown }).count : undefined);
  if (count === null) return { status: 400, body: { error: "invalid_request" } };
  const campaign = await getCampaign(user.id, campaignId);
  if (!campaign) return { status: 404, body: { error: "not_found" } };
  const business = await getBusiness(user.id, campaign.businessId);
  if (!business) return { status: 404, body: { error: "not_found" } };

  // El lote queda en el negocio de la campaña (no en el activo, que puede ser otro al momento de buscar).
  const result = await runBusinessSearch(user, { keywords: searchKeywords(campaign), country: business.country || business.location, count }, { locale, businessId: campaign.businessId });
  const batchId = result.status === 200 && typeof result.body.batchId === "string" ? result.body.batchId : "";
  if (!batchId) return result; // Error de la búsqueda tal cual /api/search (mensaje, credits, required).
  await appendCampaignBatch(campaign.id, batchId);
  const created = Array.isArray(result.body.leads) ? result.body.leads.length : 0;
  const skippedOwned = Number(result.body.skippedOwned) || 0;
  return { status: 200, body: { batchId, created, credits: result.body.credits, ...(skippedOwned > 0 ? { skippedOwned } : {}) }, refreshSession: true };
}

// ---------- Administrar negocios ----------

// Mismos topes que toBusiness/businessRecord (mapping.ts).
const BUSINESS_EDIT = { name: 200, domain: 255, summary: 2000, location: 200, headline: 300, items: 20, item: 300 } as const;
export type BusinessEdit = { name: string; domain: string; summary: string; location: string; headline: string; value_props: string[]; buyer_searches: string[] };

/** Body de PATCH /api/businesses/<id> → campos persistibles; null si no es objeto, un tipo no coincide o el nombre queda vacío. Faltante = "" / []. */
export function parseBusinessEdit(raw: unknown): BusinessEdit | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const text = (key: keyof typeof BUSINESS_EDIT): string | null => {
    const value = body[key] ?? "";
    return typeof value === "string" ? value.trim().slice(0, BUSINESS_EDIT[key]).trim() : null;
  };
  const list = (key: string): string[] | null => {
    const value = body[key] ?? [];
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return null;
    return (value as string[]).map((item) => item.trim().slice(0, BUSINESS_EDIT.item).trim()).filter(Boolean).slice(0, BUSINESS_EDIT.items);
  };
  const [name, domain, summary, location, headline] = (["name", "domain", "summary", "location", "headline"] as const).map(text);
  const valueProps = list("valueProps");
  const buyerSearches = list("buyerSearches");
  if (!name || domain === null || summary === null || location === null || headline === null || !valueProps || !buyerSearches) return null;
  return { name, domain, summary, location, headline, value_props: valueProps, buyer_searches: buyerSearches };
}

/** Edita la ficha de un negocio propio. Solo los 7 campos de parseBusinessEdit llegan a PocketBase. */
export async function editBusiness(userId: string, id: string, rawBody: unknown): Promise<Outcome<Business>> {
  if (!isRecordId(id)) return fail(404, "not_found");
  const patch = parseBusinessEdit(rawBody);
  if (!patch) return fail(400, "invalid_request");
  // Sin acceso al negocio = no existe para este usuario; con acceso pero sin permiso de configurarlo (vendedor) = prohibido.
  const access = await resolveAccess(userId, id);
  if (!access) return fail(404, "not_found");
  if (!(await requirePermission(userId, id, "business_config"))) return fail(403, "forbidden");
  // updateBusiness verifica la propiedad / membresía antes del PATCH.
  const business = await updateBusiness(userId, id, patch);
  return business ? { ok: true, value: business } : fail(404, "not_found");
}

/**
 * Borrado lógico de un negocio propio: active = false y nada se elimina (lotes, leads, contactos, campañas, propuestas y conexión Google
 * quedan en la base, los filtros los ocultan). Si era el activo (o el usuario no tenía uno válido), activa el más reciente que quede.
 */
export async function deleteBusiness(userId: string, id: string): Promise<Outcome<{ deletedId: string; activeId: string }>> {
  if (!isRecordId(id)) return fail(404, "not_found");
  const access = await resolveAccess(userId, id);
  if (!access) return fail(404, "not_found");
  // Solo el dueño borra el negocio (los admin no).
  if (!(await requirePermission(userId, id, "business_delete"))) return fail(403, "forbidden");
  // El activo se lee antes de borrar: después ya no se puede distinguir "era este" de "no había".
  const [business, activeBefore, owned] = await Promise.all([getBusiness(userId, id), getActiveBusinessId(userId), listOwnedBusinesses(userId)]);
  if (!business) return fail(404, "not_found");
  // El último no se borra: listBusinessesWithProfile lo recrearía desde el perfil comercial en el próximo GET.
  // Pre-chequeo barato; la garantía real es el re-conteo posterior a desactivar (check-then-act).
  if (owned.length <= 1) return fail(409, "last_business");
  // Sin la columna businesses.active (migración 1796300000 sin aplicar) el PATCH se ignora en silencio y el negocio seguiría en la lista:
  // se falla antes de tocar nada en vez de responder 200 sin borrar.
  if (!(await businessSoftDeleteReady(userId, business.id))) return fail(503, "migration_pending");
  // Primero se desactiva, después se cierra WhatsApp: si algo falla antes, la sesión del negocio sigue viva y el negocio también.
  try {
    await deactivateBusiness(userId, business.id);
  } catch (error) {
    if (error instanceof SoftDeleteUnavailableError) return fail(503, "migration_pending");
    throw error;
  }
  // Re-conteo: dos borrados concurrentes pueden haber pasado el pre-chequeo. Si no queda ninguno vivo, se revierte este.
  if ((await listOwnedBusinesses(userId)).length === 0) {
    await reactivateBusiness(userId, business.id);
    return fail(409, "last_business");
  }
  // Best-effort: si el worker no responde, el negocio ya está inactivo (sus callbacks se ignoran por negocio inactivo).
  if (isWhatsAppConfigured()) await stopBusinessWhatsAppSession(business.id, userId).catch(() => undefined);
  const activeId = activeBefore && activeBefore !== business.id ? activeBefore : await activateLatestBusiness(userId);
  return { ok: true, value: { deletedId: business.id, activeId } };
}

export async function editProposal(userId: string, id: string, rawBody: unknown): Promise<Outcome<Proposal>> {
  const proposal = isRecordId(id) ? await getProposal(userId, id) : null;
  if (!proposal) return fail(404, "not_found");
  if (!isEditableStatus(proposal.status)) return fail(409, "already_sent");
  const patch = parseProposalPatch(rawBody, proposal.channel);
  if (!patch) return fail(400, "invalid_request");
  return { ok: true, value: await patchProposal(proposal.id, patch) };
}

// Un envío por propuesta a la vez: atajo en memoria por instancia + claim en la base (claimProposalSend) entre instancias.
const sending = new Set<string>();
const emailLog = (subject: string, body: string) => `${subject}\n\n${body}`.slice(0, 4000); // mismo formato que leadtita-tools
const SEND_STATUS: Record<string, number> = { needs_whatsapp: 409, needs_gmail: 409, recipient_missing: 409, limit_reached: 429, send_failed: 502 };
const statusOf = (code: string) => (isSendCapCode(code) ? 429 : SEND_STATUS[code] ?? 502);
const SENT_PERSIST_RETRY_MS = [150, 400];

/** Marca "sent" con reintentos: el mensaje ya salió, perder este PATCH es lo que reabriría el reenvío. */
async function persistSent(id: string): Promise<Proposal> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await patchProposal(id, { status: "sent", error: "", sent_at: isoToPb(new Date().toISOString()) });
    } catch (error) {
      if (attempt >= SENT_PERSIST_RETRY_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, SENT_PERSIST_RETRY_MS[attempt]));
    }
  }
}

/**
 * Envía la propuesta por la integración real. Éxito → sent + sent_at; fallo → failed + código (la propuesta sigue editable).
 * `userId` = dueño del negocio; `actorId` = quien confirma el envío (un vendedor manda por su cuenta salvo que el dueño habilite la del negocio).
 */
export async function sendProposal(userId: string, id: string, actorId: string = userId): Promise<Outcome<Proposal>> {
  const proposal = isRecordId(id) ? await getProposal(userId, id) : null;
  if (!proposal) return fail(404, "not_found");
  if (proposal.status === "sent" || sending.has(proposal.id)) return fail(409, "already_sent");
  sending.add(proposal.id);
  let marker = ""; // claim propio en la base; "" = sin claim o ya resuelto (sent/failed lo pisan)
  try {
    const claim = await claimProposalSend(proposal.id);
    if (!claim.ok) return claim.reason === "not_found" ? fail(404, "not_found") : fail(409, "already_sent");
    marker = claim.marker;
    // El lead tiene que ser de este negocio: se envía con el Gmail/WhatsApp de la propuesta y el contacto se registra en su Lead Suite.
    if (isRecordId(proposal.leadId) && !(await leadInBusiness(userId, proposal.leadId, proposal.businessId))) {
      await patchProposal(proposal.id, { status: "failed", error: "recipient_missing" });
      marker = "";
      return fail(SEND_STATUS.recipient_missing, "recipient_missing");
    }
    const code = proposal.channel === "gmail" ? await deliverGmail(userId, proposal, actorId) : await deliverWhatsApp(userId, proposal, actorId);
    if (code) {
      await patchProposal(proposal.id, { status: "failed", error: code });
      marker = "";
      return fail(statusOf(code), code);
    }
    try {
      const saved = await persistSent(proposal.id);
      marker = "";
      return { ok: true, value: saved };
    } catch (error) {
      // El mensaje salió y la base no lo registró: el claim queda en la fila (bloquea el reenvío mientras viva) y se responde enviado.
      console.error("Proposal sent but not persisted", error instanceof Error ? error.name : "unknown");
      marker = "";
      return { ok: true, value: { ...proposal, status: "sent", error: "", sentAt: new Date().toISOString() } };
    }
  } finally {
    sending.delete(proposal.id);
    // Falló algo antes de enviar (excepción): se libera el claim para que se pueda reintentar.
    if (marker) await releaseProposalClaim(proposal.id, marker, proposal.error).catch(() => undefined);
  }
}

/** "" = enviado; si no, el código de error del contrato. */
async function deliverGmail(userId: string, proposal: Proposal, actorId: string): Promise<string> {
  // Cada negocio manda con su propio Gmail: el de la propuesta, no el activo (o la cuenta propia del vendedor).
  const businessId = proposal.businessId;
  const account = await resolveSendAccount("email", { actorId, ownerId: userId, businessId: businessId || undefined });
  if (!account) return "needs_gmail";
  const to = isValidEmail(proposal.to) ? proposal.to : proposal.leadId ? await getLeadEmail(userId, proposal.leadId, businessId) : "";
  if (!to || !isValidEmail(to)) return "recipient_missing";
  // Topes del dueño (por cuenta y por vendedor) y cupo del plan: se reservan antes de enviar y se devuelven si no sale.
  const caps = await reserveSend({ channel: "email", account, actorId, ownerId: userId, businessId: businessId || undefined }, 1);
  if (!caps.granted) return caps.code ?? "limit_reached";
  const quota = await reserveGmailDailyUsage(userId, 1);
  if (!quota.granted) { await caps.settle(0); return "limit_reached"; }
  try {
    await sendGmail(account.userId, { to, subject: proposal.subject, text: proposal.body }, account.businessId, account.personal);
  } catch (error) {
    await quota.settle(0).catch(() => undefined);
    await caps.settle(0);
    if (error instanceof GmailNotConnectedError) return "needs_gmail";
    if (error instanceof GmailQuotaError) return "limit_reached";
    console.error("Proposal Gmail send failed", error instanceof Error ? error.name : "unknown");
    return "send_failed";
  }
  if (proposal.leadId) {
    await recordLeadContact(userId, { leadId: proposal.leadId, channel: "email", message: emailLog(proposal.subject, proposal.body), contactedAt: new Date().toISOString() }, { businessId, ...accountTag(account), author: actorId }).catch(() => undefined);
  }
  return "";
}

/** Cola del worker Baileys (espaciado, cupo mensual). El callback "sent" del worker registra el contacto en Lead Suite. */
async function deliverWhatsApp(userId: string, proposal: Proposal, actorId: string): Promise<string> {
  const businessId = proposal.businessId;
  const account = await resolveSendAccount("whatsapp", { actorId, ownerId: userId, businessId: businessId || undefined });
  if (!account) return "needs_whatsapp";
  // El worker exige un lead (su callback registra el contacto): sin lead no hay destinatario válido.
  if (!proposal.leadId) return "recipient_missing";
  // /explorar guarda el destinatario como dígitos E.164 sin "+".
  const phone = whatsAppDigits(/^\d{8,15}$/.test(proposal.to) ? `+${proposal.to}` : proposal.to) || await getLeadWhatsApp(userId, proposal.leadId);
  if (!phone) return "recipient_missing";
  const quota = await whatsAppMonthlyUsage(userId, businessId).catch(() => null);
  if (quota && quota.remaining < 1) return "limit_reached";
  // Topes del dueño (por número y por vendedor): se reservan antes de encolar y se devuelven si no se encola.
  const caps = await reserveSend({ channel: "whatsapp", account, actorId, ownerId: userId, businessId: businessId || undefined }, 1);
  if (!caps.granted) return caps.code ?? "limit_reached";
  // Ref estable por propuesta: un reintento llega al worker como duplicado y no se manda dos veces.
  const ref = createHash("sha256").update(`proposal:${userId}:${proposal.id}`).digest("hex").slice(0, 40);
  let queued = 0;
  try {
    const result = await enqueueWhatsApp(account.userId, [{ ref, leadId: proposal.leadId, phone, text: proposal.body }], account.businessId, ownWhatsApp(account));
    if (result.invalid.length) return "recipient_missing";
    if (result.queued.includes(ref)) { queued = 1; return ""; }
    if (!result.duplicates.includes(ref)) return "send_failed";
    // Ya estaba en el worker: solo cuenta como enviado si no falló allá.
    return (await getWhatsAppMessageStatus(account.userId, ref, account.businessId, ownWhatsApp(account))).status === "failed" ? "send_failed" : "";
  } catch (error) {
    if (error instanceof WhatsAppNotConnectedError) return "needs_whatsapp";
    console.error("Proposal WhatsApp send failed", error instanceof Error ? error.name : "unknown");
    return "send_failed";
  } finally {
    await caps.settle(queued);
  }
}
