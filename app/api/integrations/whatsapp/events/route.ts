import { ensureLeadContacted, getUserLead, listLeadContacts, recordLeadContact } from "@/lib/server/lead-suite";
import { isWorkerRequest } from "@/lib/server/whatsapp";
import { settleScheduledWhatsApp } from "@/lib/server/scheduled-messages";
import { saveContactWhatsAppRef } from "@/lib/server/contacts-auto-update";
import { getBusinessOwnerId } from "@/lib/server/workspace/active";
import { resolvePersonalWhatsAppEvent } from "@/lib/server/teams/personal-events";
import { findNumberBySession } from "@/lib/server/whatsapp-numbers";
import { summarizeReplies } from "@/lib/lead-suite";
import { json } from "../../google/_shared";

// Worker → app callbacks (shared secret, never a browser). Retried by the worker, so each effect is idempotent.

const ID = /^[a-zA-Z0-9]{15}$/;
const MAX_BODY_BYTES = 16_000;
const REPLY_NOTE_MAX = 500;
// Lead statuses a reply may move forward (never downgrade a meeting / won / lost). "replied" is accepted so a human
// reply can follow an auto-reply (< MIN_HUMAN_REPLY_DELAY_MS) that the worker also reports.
const BEFORE_REPLY = new Set(["not_contacted", "contacted", "replied"]);
// Contacts read to dedupe a reply: enough to hold the last send and the replies after it.
const REPLY_CHECK_CONTACTS = 50;

// Sessions are keyed by business: `businessId` is resolved to its owner. Legacy `userId` (callbacks queued before the change) is used as-is.
// A member's own WhatsApp session is keyed by the member's user id: when the key is no business, the owner and business come from the lead's batch.
type WorkerEvent = { type?: unknown; businessId?: unknown; userId?: unknown; leadId?: unknown; ref?: unknown; text?: unknown; at?: unknown; reason?: unknown };

function eventTime(value: unknown) {
  const date = new Date(typeof value === "string" ? value : "");
  return Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 60_000 ? new Date().toISOString() : date.toISOString();
}

export async function POST(request: Request) {
  if (!isWorkerRequest(request)) return json({ error: "unauthorized" }, 401);
  let event: WorkerEvent;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
    event = JSON.parse(raw) as WorkerEvent;
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  let businessId = typeof event.businessId === "string" && ID.test(event.businessId) ? event.businessId : "";
  const leadId = typeof event.leadId === "string" && ID.test(event.leadId) ? event.leadId : "";
  let userId = !businessId && typeof event.userId === "string" && ID.test(event.userId) ? event.userId : "";
  if ((!businessId && !userId) || !leadId) return json({ error: "invalid_body" }, 400);
  // Sesión propia de un miembro: el id de sesión es el del miembro; queda anotado en el contacto (Inbox/Outbox: cuenta "Personal").
  let personalSender = "";
  // Varios números: la clave de sesión puede ser la de un número nuevo (whatsapp_numbers). Se traduce a la clave histórica equivalente (el negocio,
  // o el usuario dueño de un número personal) y sigue el mismo camino de siempre. Sin fila (sesión histórica) la clave queda como viene.
  if (businessId) {
    try {
      const number = await findNumberBySession(businessId);
      if (number) businessId = number.kind === "personal" ? number.ownerUserId : number.businessId;
    } catch (error) {
      console.error("WhatsApp number lookup failed", error instanceof Error ? error.message : "unknown");
      return json({ error: "event_failed" }, 503);
    }
  }
  if (businessId) {
    try {
      userId = await getBusinessOwnerId(businessId);
    } catch (error) {
      console.error("WhatsApp event owner lookup failed", error instanceof Error ? error.message : "unknown");
      return json({ error: "event_failed" }, 503);
    }
    if (!userId) {
      try {
        const personal = await resolvePersonalWhatsAppEvent(businessId, leadId);
        if (personal) {
          personalSender = businessId;
          userId = personal.ownerId;
          businessId = personal.businessId;
        }
      } catch (error) {
        console.error("WhatsApp personal event lookup failed", error instanceof Error ? error.message : "unknown");
        return json({ error: "event_failed" }, 503);
      }
    }
    // 200 so the worker stops retrying an event for a deleted business.
    if (!userId) return json({ ok: true, ignored: "unknown_business" });
  }
  const accountOpts = { account: personalSender ? "own" : "business", sender: personalSender } as const;
  const at = eventTime(event.at);
  const since = new Date(new Date(at).getTime() - 10 * 60_000).toISOString();

  try {
    if (event.type === "sent") {
      const message = typeof event.text === "string" ? event.text.slice(0, 4000) : "";
      if (!message) return json({ error: "invalid_body" }, 400);
      const { items: recent } = await listLeadContacts(userId, { leadId, from: since, perPage: 20 });
      const logged = recent.find((contact) => contact.channel === "whatsapp" && contact.message === message);
      if (!logged) {
        const created = await recordLeadContact(userId, { leadId, channel: "whatsapp", message, contactedAt: at }, { businessId: businessId || undefined, ...accountOpts });
        // Ref del worker en el contacto: el cron de "Actualización Automática" revisa con él si hubo respuesta.
        await saveContactWhatsAppRef(created.id, event.ref);
      } else {
        await ensureLeadContacted(userId, leadId, at);
        await saveContactWhatsAppRef(logged.id, event.ref);
      }
      if (typeof event.ref === "string") await settleScheduledWhatsApp(userId, event.ref, "sent", at);
      return json({ ok: true });
    }

    if (event.type === "replied") {
      const lead = await getUserLead(userId, leadId);
      if (!lead) return json({ ok: true, ignored: "lead_not_found" });
      if (!BEFORE_REPLY.has(lead.contactStatus)) return json({ ok: true, ignored: "status" });
      const { items: history } = await listLeadContacts(userId, { leadId, to: at, perPage: REPLY_CHECK_CONTACTS });
      const atMs = Date.parse(at);
      // Worker retry of this same event.
      if (history.some((contact) => contact.channel === "whatsapp" && contact.status === "replied" && Date.parse(contact.contactedAt) === atMs)) return json({ ok: true });
      // A reply that counts (2-minute rule) is already logged after the last send: only an auto-reply lets a new one in.
      const summary = summarizeReplies(history);
      const lastSentAt = Math.max(0, ...history.filter((contact) => contact.status === "contacted").map((contact) => Date.parse(contact.contactedAt)));
      if (history.some((contact) => contact.status === "replied" && Date.parse(contact.contactedAt) >= lastSentAt && !summary.automaticIds.has(contact.id))) return json({ ok: true });
      // The lead's text is untrusted data: stored as a plain note, never interpreted.
      const reply = typeof event.text === "string" ? event.text.trim().slice(0, REPLY_NOTE_MAX) : "";
      await recordLeadContact(userId, { leadId, channel: "whatsapp", status: "replied", message: "", notes: reply ? `Respuesta: ${reply}` : "", contactedAt: at }, { businessId: businessId || undefined, ...accountOpts });
      return json({ ok: true });
    }

    if (event.type === "failed") {
      console.warn("WhatsApp send failed", typeof event.reason === "string" ? event.reason.slice(0, 80) : "unknown");
      if (typeof event.ref === "string") await settleScheduledWhatsApp(userId, event.ref, "failed", at);
      return json({ ok: true });
    }

    return json({ error: "unknown_type" }, 400);
  } catch (error) {
    console.error("WhatsApp event failed", error instanceof Error ? error.message : "unknown");
    // 5xx so the worker retries.
    return json({ error: "event_failed" }, 503);
  }
}
