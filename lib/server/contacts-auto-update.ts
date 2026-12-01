import "server-only";
import { buildAutoUpdateItems, type AutoUpdateContactRow } from "@/lib/contacts-auto-update";
import { groupByBusiness, type BusinessContactRow } from "@/lib/send-business";
import { toPbDate } from "@/lib/lead-suite";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import { syncWhatsAppContacts } from "@/lib/server/whatsapp-contact-sync";

// "Actualización Automática" de Contactados. Los campos `users.auto_update_contacts` y `lead_contacts.whatsapp_ref`
// llegan con la migración 1796000000; hasta que se aplique, todo esto degrada sin romper (preferencia no disponible,
// el cron no encuentra usuarios, el ref no se guarda).
const PREF_FIELD = "auto_update_contacts";
const USERS_PER_PAGE = 100;
const CONCURRENCY = 3;
/** Solo envíos recientes: un mensaje sin respuesta tras una semana ya no se revisa todos los días. */
const LOOKBACK_DAYS = 7;
const CONTACTS_PER_USER = 100;
const REF = /^[a-f0-9]{40}$/;

type List<T> = { items: T[]; totalPages: number };
const quote = (value: string) => JSON.stringify(value);
const userPath = (userId: string) => `/api/collections/users/records/${encodeURIComponent(userId)}?fields=${PREF_FIELD}`;
/** 400 de PocketBase en un filtro o campo = la migración todavía no se aplicó. */
const missingField = (error: unknown) => error instanceof PocketBaseRequestError && error.status === 400;

export class AutoUpdateUnavailableError extends Error {
  constructor() {
    super("auto_update_unavailable");
    this.name = "AutoUpdateUnavailableError";
  }
}

export type AutoUpdatePreference = { enabled: boolean; available: boolean };

export async function getAutoUpdatePreference(userId: string): Promise<AutoUpdatePreference> {
  const record = await pocketBaseFetch<Record<string, unknown>>(userPath(userId));
  return { enabled: record[PREF_FIELD] === true, available: PREF_FIELD in record };
}

/** PocketBase ignora campos desconocidos: si la respuesta no trae el campo, no se guardó. */
export async function setAutoUpdatePreference(userId: string, enabled: boolean): Promise<AutoUpdatePreference> {
  const record = await pocketBaseFetch<Record<string, unknown>>(userPath(userId), { method: "PATCH", body: JSON.stringify({ [PREF_FIELD]: enabled }) });
  if (!(PREF_FIELD in record)) throw new AutoUpdateUnavailableError();
  return { enabled: record[PREF_FIELD] === true, available: true };
}

/** Guarda el ref del worker en el contacto de WhatsApp. Best effort: sin la migración PocketBase lo ignora. */
export async function saveContactWhatsAppRef(contactId: string, ref: unknown): Promise<void> {
  if (typeof ref !== "string" || !REF.test(ref)) return;
  try {
    await pocketBaseFetch(`/api/collections/lead_contacts/records/${encodeURIComponent(contactId)}?fields=id`, { method: "PATCH", body: JSON.stringify({ whatsapp_ref: ref }) });
  } catch (error) {
    console.warn("WhatsApp ref not saved", error instanceof Error ? error.name : "unknown");
  }
}

async function listAutoUpdateUsers(page: number): Promise<List<{ id: string }>> {
  try {
    return await pocketBaseFetch<List<{ id: string }>>(`/api/collections/users/records?${new URLSearchParams({
      filter: `${PREF_FIELD} = true`,
      sort: "created",
      page: String(page),
      perPage: String(USERS_PER_PAGE),
      fields: "id",
    })}`);
  } catch (error) {
    if (missingField(error)) return { items: [], totalPages: 0 };
    throw error;
  }
}

type PendingContact = AutoUpdateContactRow & BusinessContactRow;

async function pendingContacts(userId: string, now: number): Promise<PendingContact[]> {
  const since = toPbDate(new Date(now - LOOKBACK_DAYS * 86_400_000));
  try {
    // `business` del contacto, o el del lote de su lead (expand) para contactos anteriores a la migración: cada grupo se
    // consulta en la sesión de WhatsApp de su negocio, no en la del negocio activo.
    const result = await pocketBaseFetch<List<PendingContact>>(`/api/collections/lead_contacts/records?${new URLSearchParams({
      filter: `user = ${quote(userId)} && channel = "whatsapp" && status = "contacted" && whatsapp_ref != "" && contacted_at >= ${quote(since)}`,
      sort: "-contacted_at",
      perPage: String(CONTACTS_PER_USER),
      skipTotal: "1",
      expand: "lead.batch",
      fields: "lead,message,whatsapp_ref,business,expand.lead.expand.batch.business",
    })}`);
    return result.items;
  } catch (error) {
    if (missingField(error)) return [];
    throw error;
  }
}

type Outcome = "synced" | "skipped";
export type AutoUpdateRunResult = { processed: number; synced: number; skipped: number; failed: number; stoppedEarly: boolean };

/**
 * Por usuario y por negocio: el mismo caso de uso que la sincronización de WhatsApp del chat, con los refs guardados,
 * contra la sesión del negocio que envió cada mensaje. Los contactos sin negocio (datos viejos) usan el activo, como antes.
 * Los negocios de un usuario se procesan en serie: comparten el límite del worker de la cuenta.
 */
async function processUser(userId: string, now: number): Promise<Outcome> {
  let synced = false;
  for (const [businessId, contacts] of groupByBusiness(await pendingContacts(userId, now))) {
    const items = buildAutoUpdateItems(contacts);
    if (!items.length) continue;
    const result = await syncWhatsAppContacts(userId, items, businessId || undefined);
    // 503 = WhatsApp sin sesión o worker caído en ese negocio: se reintenta mañana.
    if (result.status === 503) continue;
    if (result.status !== 200) throw new Error(`sync_${result.status}`);
    synced = true;
  }
  return synced ? "synced" : "skipped";
}

/** Recorre los usuarios con la preferencia activa, de a páginas y con concurrencia acotada. Se detiene antes de `deadline`. */
export async function runContactsAutoUpdate(now: number, deadline: number): Promise<AutoUpdateRunResult> {
  const result: AutoUpdateRunResult = { processed: 0, synced: 0, skipped: 0, failed: 0, stoppedEarly: false };
  for (let page = 1; ; page += 1) {
    const { items, totalPages } = await listAutoUpdateUsers(page);
    for (let i = 0; i < items.length; i += CONCURRENCY) {
      if (Date.now() > deadline) return { ...result, stoppedEarly: true };
      const outcomes = await Promise.allSettled(items.slice(i, i + CONCURRENCY).map((user) => processUser(user.id, now)));
      for (const outcome of outcomes) {
        result.processed += 1;
        if (outcome.status === "rejected") {
          result.failed += 1;
          console.error("[contacts-auto-update]", outcome.reason instanceof Error ? outcome.reason.message : "unknown");
        } else result[outcome.value] += 1;
      }
    }
    if (page >= totalPages || !items.length) return result;
  }
}
