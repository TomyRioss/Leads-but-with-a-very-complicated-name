import "server-only";
import { createHash } from "node:crypto";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { getActiveBusinessId } from "@/lib/server/workspace/active";
import { isoToPb, isRecordId, quote } from "@/lib/server/workspace/mapping";

// Borradores de Leadtita (tarjetas send_email / send_email_batch / send_whatsapp_batch) como filas de proposals:
// source "leadtita", sin campaña, negocio activo. source_ref (hash del contenido) los hace idempotentes por usuario.

export type LeadtitaDraftItem = { leadId?: string; leadName: string; channel: "gmail" | "whatsapp"; to: string; subject?: string; body: string };

// = max(EMAIL_BATCH_MAX, WHATSAPP_BATCH_MAX) de leadtita-tools / whatsapp (ambos 10). Literal: leadtita-tools importa este módulo.
export const LEADTITA_DRAFTS_MAX = 10;

const LIMITS = { leadName: 255, to: 500, subject: 200, body: 5000 } as const;
const COLLECTION = "/api/collections/proposals/records";
const listPath = (params: Record<string, string>) => `${COLLECTION}?${new URLSearchParams({ skipTotal: "1", ...params })}`;
const ownLeadtita = (userId: string) => `user = ${quote(userId)} && source = "leadtita"`;
const anyOf = (field: string, values: string[]) => `(${values.map((value) => `${field} = ${quote(value)}`).join(" || ")})`;
const logError = (label: string, error: unknown) => console.error(label, error instanceof Error ? error.name : "unknown");

type Draft = { ref: string; record: Record<string, unknown> };

/** Fila lista para guardar (sin user/business) o null si el item no es válido. */
function toDraft(userId: string, item: LeadtitaDraftItem): Draft | null {
  if (!item || (item.channel !== "gmail" && item.channel !== "whatsapp")) return null;
  const body = typeof item.body === "string" ? item.body.slice(0, LIMITS.body) : "";
  if (!body.trim()) return null;
  const leadId = isRecordId(item.leadId) ? item.leadId : undefined;
  const to = typeof item.to === "string" ? item.to.slice(0, LIMITS.to) : "";
  const subject = item.channel === "gmail" && typeof item.subject === "string" ? item.subject.slice(0, LIMITS.subject) : undefined;
  const leadName = typeof item.leadName === "string" ? item.leadName.slice(0, LIMITS.leadName) : "";
  const ref = createHash("sha256").update(JSON.stringify([userId, item.channel, leadId ?? "", to, subject ?? "", body])).digest("hex").slice(0, 40);
  return {
    ref,
    record: { ...(leadId ? { lead: leadId } : {}), lead_name: leadName, channel: item.channel, to, subject: subject ?? "", body, status: "draft", error: "", source: "leadtita", source_ref: ref },
  };
}

// Solo borradores pendientes: al enviarse, source_ref pasa a "<ref>:sent:<id>" y el mismo mensaje se puede volver a preparar.
async function findByRefs(userId: string, refs: string[]): Promise<Map<string, string>> {
  const list = await pocketBaseFetch<{ items: { id: string; source_ref?: string }[] }>(listPath({
    filter: `${ownLeadtita(userId)} && status != "sent" && ${anyOf("source_ref", refs)}`, fields: "id,source_ref", perPage: String(refs.length),
  }));
  return new Map(list.items.filter((row) => row.source_ref).map((row) => [row.source_ref as string, row.id]));
}

/** Crea la fila; si choca con el índice único (otra corrida la creó) reusa la existente. null si no se pudo. */
async function createDraft(userId: string, businessId: string, draft: Draft, actorId?: string): Promise<string | null> {
  try {
    const row = await pocketBaseFetch<{ id: string }>(COLLECTION, { method: "POST", body: JSON.stringify({ ...draft.record, user: userId, business: businessId, ...(actorId ? { created_by: actorId } : {}) }) });
    return row.id;
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 400) {
      const existing = await findByRefs(userId, [draft.ref]).catch(() => null);
      const id = existing?.get(draft.ref);
      if (id) return id;
    }
    logError("Leadtita draft save failed", error);
    return null;
  }
}

/** One proposal per item (source "leadtita", status "draft", active business, no campaign). Returns ids aligned with items (null where not saved). Never throws. */
/** `userId` = dueño del negocio (las propuestas cuelgan de él); `businessId` = negocio del turno (sin él, el activo del dueño). `actorId` = quien lo preparó (proposals.created_by: el vendedor solo ve las suyas). `onCreated` recibe cuántas propuestas se crearon de verdad (no las reutilizadas). */
export async function saveLeadtitaDrafts(userId: string, items: LeadtitaDraftItem[], businessId?: string, onCreated?: (created: { count: number; firstId: string }) => void, actorId?: string): Promise<(string | null)[]> {
  const list = Array.isArray(items) ? items : [];
  const drafts = list.map((item, index) => (index < LEADTITA_DRAFTS_MAX ? toDraft(userId, item) : null));
  const result: (string | null)[] = drafts.map(() => null);
  const unique = new Map<string, Draft>();
  for (const draft of drafts) if (draft && !unique.has(draft.ref)) unique.set(draft.ref, draft);
  if (!isRecordId(userId) || unique.size === 0) return result;
  try {
    const business = businessId || await getActiveBusinessId(userId);
    if (!business) return result;
    const ids = await findByRefs(userId, [...unique.keys()]);
    const missing = [...unique.values()].filter((draft) => !ids.has(draft.ref));
    const created = await Promise.all(missing.map((draft) => createDraft(userId, business, draft, actorId)));
    missing.forEach((draft, index) => { if (created[index]) ids.set(draft.ref, created[index]); });
    const madeIds = created.filter((id): id is string => Boolean(id));
    if (madeIds.length) onCreated?.({ count: madeIds.length, firstId: madeIds[0] });
    return drafts.map((draft) => (draft ? ids.get(draft.ref) ?? null : null));
  } catch (error) {
    logError("Leadtita drafts save failed", error);
    return result;
  }
}

/** A sent draft: its id plus the final text the user confirmed on the card (edits included), when known. */
export type LeadtitaSentDraft = { id: string; subject?: string; body?: string };

/**
 * Marks the user's leadtita proposals as sent (status "sent", sent_at now, error "") with the final subject/body, and
 * frees their source_ref ("<ref>:sent:<id>") so the same message can be prepared again as a new draft.
 * Ignores ids not owned / not leadtita / already sent. Never throws.
 */
export async function markLeadtitaDraftsSent(userId: string, sent: LeadtitaSentDraft[]): Promise<void> {
  const byId = new Map<string, LeadtitaSentDraft>();
  for (const item of Array.isArray(sent) ? sent : []) if (item && isRecordId(item.id) && !byId.has(item.id) && byId.size < LEADTITA_DRAFTS_MAX) byId.set(item.id, item);
  if (!isRecordId(userId) || byId.size === 0) return;
  try {
    const list = await pocketBaseFetch<{ items: { id: string; channel?: string; source_ref?: string }[] }>(listPath({
      filter: `${ownLeadtita(userId)} && status != "sent" && ${anyOf("id", [...byId.keys()])}`, fields: "id,channel,source_ref", perPage: String(byId.size),
    }));
    const sentAt = isoToPb(new Date().toISOString());
    await Promise.all(list.items.map((row) => {
      const { subject, body } = byId.get(row.id) ?? {};
      const patch = {
        status: "sent", sent_at: sentAt, error: "",
        source_ref: row.source_ref ? `${row.source_ref.slice(0, 40)}:sent:${row.id}` : "",
        ...(typeof body === "string" && body.trim() ? { body: body.slice(0, LIMITS.body) } : {}),
        ...(row.channel === "gmail" && typeof subject === "string" && subject.trim() ? { subject: subject.slice(0, LIMITS.subject) } : {}),
      };
      return pocketBaseFetch(`${COLLECTION}/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify(patch) }).catch((error) => logError("Leadtita draft mark sent failed", error));
    }));
  } catch (error) {
    logError("Leadtita drafts mark sent failed", error);
  }
}
