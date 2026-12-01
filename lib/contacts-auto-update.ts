// Regla pura del cron "Actualización Automática": qué contactos de WhatsApp se revisan por usuario.

/** Mismos límites que acepta syncWhatsAppContacts (1-25 ítems, ref hex de 40, mensaje <= 1500). */
export const AUTO_UPDATE_MAX_ITEMS = 25;
const MESSAGE_MAX = 1500;
const REF = /^[a-f0-9]{40}$/;
const ID = /^[a-zA-Z0-9]{15}$/;

export type AutoUpdateContactRow = { lead?: unknown; message?: unknown; whatsapp_ref?: unknown };
export type AutoUpdateSyncItem = { leadId: string; ref: string; message: string };

/**
 * Filas ordenadas de más nueva a más vieja → ítems para syncWhatsAppContacts: uno por lead (el envío más reciente),
 * refs sin repetir. Filas sin ref (contactos anteriores a la migración) o inválidas se saltean.
 */
export function buildAutoUpdateItems(rows: readonly AutoUpdateContactRow[]): AutoUpdateSyncItem[] {
  const items: AutoUpdateSyncItem[] = [];
  const leads = new Set<string>();
  const refs = new Set<string>();
  for (const row of rows) {
    if (items.length >= AUTO_UPDATE_MAX_ITEMS) break;
    const leadId = typeof row.lead === "string" ? row.lead : "";
    const ref = typeof row.whatsapp_ref === "string" ? row.whatsapp_ref : "";
    const message = typeof row.message === "string" ? row.message.trim() : "";
    if (!ID.test(leadId) || !REF.test(ref) || !message || message.length > MESSAGE_MAX) continue;
    if (leads.has(leadId) || refs.has(ref)) continue;
    leads.add(leadId);
    refs.add(ref);
    items.push({ leadId, ref, message });
  }
  return items;
}
