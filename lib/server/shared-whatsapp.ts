import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { fromPbDate, normalizeChannel, type LeadContact } from "@/lib/lead-suite";
import { scopeActorId, type BusinessScope } from "@/lib/business-scope";
import { saveContactWhatsAppRef } from "@/lib/server/contacts-auto-update";
import { getUserLead, getUserLeadFields, recordLeadContact } from "@/lib/server/lead-suite";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { reserveSend } from "@/lib/server/send-caps";
import { whatsAppMonthlyUsage } from "@/lib/server/scheduled-messages";
import { isId } from "@/lib/server/teams/access";
import { logTeamActivity } from "@/lib/server/teams/activity";
import { readSellerShareInfo, userNames } from "@/lib/server/teams/whatsapp-share";
import { enqueueWhatsApp, getLeadWhatsApp, getWhatsAppProfilePicture, WhatsAppNotConnectedError, WhatsAppUnavailableError, WHATSAPP_TEXT_MAX } from "@/lib/server/whatsapp";
import { canReadShared, canTakeControl, isTakeover, type ShareLevel } from "@/lib/whatsapp-share";

// Chats de WhatsApp que un vendedor compartió con dueño y administradores, y "tomar control" (responder con el WhatsApp del vendedor).
// Cada función autoriza en el servidor: rol dueño/admin del negocio activo + ajuste ACTUAL del vendedor (leído fresco, sin caché).
// Un vendedor nunca pasa por acá: sus propios chats van por el Inbox normal y los de otros no existen para él.

const quote = (value: string) => JSON.stringify(value);

export type SharedAccess =
  | { ok: true; ownerId: string; businessId: string; sellerId: string; sellerName: string; level: Exclude<ShareLevel, "none"> }
  | { ok: false; status: 403 | 404 | 409; code: "forbidden" | "not_found" | "no_active_business" };

/** `need`: "read" = chats compartidos (chats o manage); "manage" = además responder (solo manage). */
export async function authorizeShared(scope: BusinessScope, sellerId: string, need: "read" | "manage"): Promise<SharedAccess> {
  if (!scope.businessId) return { ok: false, status: 409, code: "no_active_business" };
  const role = scope.role ?? "owner";
  if (role !== "owner" && role !== "admin") return { ok: false, status: 403, code: "forbidden" };
  if (!isId(sellerId) || sellerId === scopeActorId(scope)) return { ok: false, status: 404, code: "not_found" };
  const info = await readSellerShareInfo(scope.businessId, sellerId);
  if (!info) return { ok: false, status: 404, code: "not_found" };
  const allowed = need === "manage" ? canTakeControl(role, info.level) : canReadShared(role, info.level);
  if (!allowed || info.level === "none") return { ok: false, status: 403, code: "forbidden" };
  return { ok: true, ownerId: scope.userId, businessId: scope.businessId, sellerId, sellerName: info.name, level: info.level };
}

export type SharedContact = LeadContact & {
  /** "seller": lo envió el dueño del WhatsApp. "manager": lo escribió un dueño/admin que tomó el control. */
  from: "seller" | "manager" | "lead";
  fromName: string;
};

type Row = { id: string; lead: string; channel: string; message?: string; status: string; notes?: string; contacted_at: string; created: string; author?: string; expand?: { lead?: { name?: string } } };

/** Historial del lead SOLO por la cuenta personal de ese vendedor (nunca los envíos de otras cuentas ni de otros vendedores). */
export async function listSharedThread(scope: BusinessScope, access: Extract<SharedAccess, { ok: true }>, leadId: string): Promise<{ items: SharedContact[]; lead: { phone: string; email: string; website: string; category: string; address: string } } | null> {
  if (!isId(leadId) || !(await getUserLead(scope, leadId))) return null;
  const params = new URLSearchParams({
    filter: `business = ${quote(access.businessId)} && lead = ${quote(leadId)} && account = "own" && sender = ${quote(access.sellerId)}`,
    sort: "-contacted_at", perPage: "100", skipTotal: "1", expand: "lead",
    fields: "id,lead,channel,message,status,notes,contacted_at,created,author,expand.lead.name",
  });
  let rows: Row[];
  try {
    rows = (await pocketBaseFetch<{ items: Row[] }>(`/api/collections/lead_contacts/records?${params}`)).items;
  } catch (error) {
    // Sin la migración 1798700000_lead_contacts_author `author` no existe: se lee igual, sin el "enviado por".
    if (!(error instanceof PocketBaseRequestError) || error.status !== 400) throw error;
    const retry = new URLSearchParams(params);
    retry.set("fields", "id,lead,channel,message,status,notes,contacted_at,created,expand.lead.name");
    rows = (await pocketBaseFetch<{ items: Row[] }>(`/api/collections/lead_contacts/records?${retry}`)).items;
  }
  const names = await userNames(rows.map((row) => row.author ?? "").filter(Boolean));
  const items = rows.map((row): SharedContact => {
    const takeover = isTakeover(row.author, access.sellerId);
    const replied = row.status === "replied";
    return {
      id: row.id, leadId: row.lead, leadName: row.expand?.lead?.name ?? "", channel: normalizeChannel(row.channel), message: row.message ?? "",
      status: row.status as LeadContact["status"], notes: row.notes ?? "", contactedAt: fromPbDate(row.contacted_at) ?? row.contacted_at, created: fromPbDate(row.created) ?? row.created,
      from: replied ? "lead" : takeover ? "manager" : "seller",
      fromName: replied ? "" : takeover ? names.get(row.author ?? "") ?? "" : access.sellerName,
    };
  });
  const fields = await getUserLeadFields(scope, leadId);
  return { items, lead: { phone: fields?.phone ?? "", email: fields?.email ?? "", website: fields?.website ?? "", category: fields?.category ?? "", address: fields?.address ?? "" } };
}

export type TakeoverResult = { ok: true; status: "queued" } | { ok: false; status: number; code: string };

const fail = (status: number, code: string): TakeoverResult => ({ ok: false, status, code });

/**
 * Dueño/admin responde por el WhatsApp del vendedor. Exige: nivel "manage" vigente, que exista el chat de ese vendedor con ese lead,
 * cupo mensual del plan y topes de envío (se cuentan contra el vendedor: es su número). El contacto queda anotado con `author` = quien escribió (columna de la migración 1798700000_lead_contacts_author).
 */
export async function sendAsSeller(scope: BusinessScope, access: Extract<SharedAccess, { ok: true }>, leadId: string, text: string): Promise<TakeoverResult> {
  const body = text.trim();
  if (!isId(leadId) || !body || body.length > WHATSAPP_TEXT_MAX) return fail(400, "invalid_request");
  const actorId = scopeActorId(scope);
  if (!(await getUserLead(scope, leadId))) return fail(404, "lead_not_found");
  // Solo se responde en un chat que el vendedor ya tiene con ese lead: no se abre conversaciones nuevas con su número.
  const exists = await pocketBaseFetch<{ items: { id: string }[] }>(`/api/collections/lead_contacts/records?${new URLSearchParams({
    filter: `business = ${quote(access.businessId)} && lead = ${quote(leadId)} && account = "own" && sender = ${quote(access.sellerId)}`, perPage: "1", skipTotal: "1", fields: "id",
  })}`);
  if (!exists.items.length) return fail(404, "lead_not_found");
  const phone = await getLeadWhatsApp(access.ownerId, leadId);
  if (!phone) return fail(422, "recipient_missing");
  const quota = await whatsAppMonthlyUsage(access.ownerId, access.businessId).catch(() => null);
  if (quota && quota.remaining < 1) return fail(429, "whatsapp_monthly_limit");
  const caps = await reserveSend({ channel: "whatsapp", account: { userId: access.sellerId, businessId: undefined, personal: true }, actorId: access.sellerId, ownerId: access.ownerId, businessId: access.businessId }, 1);
  if (!caps.granted) return fail(429, caps.code ?? "whatsapp_monthly_limit");
  const ref = createHash("sha256").update(`takeover:${access.ownerId}:${actorId}:${leadId}:${Date.now()}:${randomBytes(8).toString("hex")}`).digest("hex").slice(0, 40);
  let queued = 0;
  try {
    // La sesión del vendedor está a su nombre; su cupo mensual cuenta en la cuenta del dueño (payer).
    const result = await enqueueWhatsApp(access.sellerId, [{ ref, leadId, phone, text: body }], undefined, access.ownerId);
    if (result.invalid.length) return fail(422, "recipient_missing");
    if (!result.queued.includes(ref)) return fail(502, "send_failed");
    queued = 1;
  } catch (error) {
    if (error instanceof WhatsAppNotConnectedError) return fail(409, "seller_whatsapp_offline");
    if (error instanceof WhatsAppUnavailableError) return fail(503, "whatsapp_unavailable");
    console.error("Take-control WhatsApp send failed", error instanceof Error ? error.name : "unknown");
    return fail(502, "send_failed");
  } finally {
    await caps.settle(queued);
  }
  // Se anota ya con quién lo escribió; el aviso "sent" del worker lo reconoce por el texto y no lo duplica.
  try {
    const created = await recordLeadContact(scope, { leadId, channel: "whatsapp", message: body, contactedAt: new Date().toISOString() }, { businessId: access.businessId, account: "own", sender: access.sellerId, author: actorId });
    await saveContactWhatsAppRef(created.id, ref);
  } catch (error) {
    console.error("Take-control contact log failed", error instanceof Error ? error.name : "unknown");
  }
  logTeamActivity(scope, "message_sent_whatsapp", { targetType: "lead", targetId: leadId, meta: { count: 1, takeover: true, seller: access.sellerId } });
  return { ok: true, status: "queued" };
}

// ---------- Avatar ----------

const IMAGE_HOST = /(^|\.)whatsapp\.net$/i;
const IMAGE_TYPE = /^image\/(jpeg|png|webp|gif)\b/i;
const IMAGE_MAX_BYTES = 256 * 1024;
const IMAGE_TIMEOUT_MS = 5_000;

/** Foto de perfil del lead (bytes) vista desde la sesión de WhatsApp indicada; null si no hay (el cliente cae a iniciales). Solo descarga del CDN de WhatsApp. */
export async function fetchAvatar(session: { userId: string; businessId?: string; personal: string | false }, phone: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  let url: string | null;
  try {
    url = await getWhatsAppProfilePicture(session.userId, phone, session.businessId, session.personal);
  } catch {
    return null;
  }
  if (!url) return null;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" || (target.port && target.port !== "443") || target.username || target.password || !IMAGE_HOST.test(target.hostname)) return null;
  try {
    const response = await fetch(target, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !IMAGE_TYPE.test(type)) return null;
    if (Number(response.headers.get("content-length") ?? 0) > IMAGE_MAX_BYTES) return null;
    const bytes = await response.arrayBuffer();
    return bytes.byteLength > 0 && bytes.byteLength <= IMAGE_MAX_BYTES ? { bytes, type } : null;
  } catch {
    return null;
  }
}
