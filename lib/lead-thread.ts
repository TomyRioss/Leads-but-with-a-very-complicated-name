// Conversación de un lead armada con su historial de contactos (lead_contacts). Funciones puras: el selfcheck las corre con node plano.
// Envíos (status "contacted") = mensajes salientes; "replied" = respuesta del lead, con su texto en las notas ("Respuesta: …").
import type { ContactChannel, LeadContact } from "./lead-suite";

export type ThreadEntry =
  | { kind: "out" | "in"; id: string; channel: ContactChannel; at: string; subject: string; text: string }
  | { kind: "event"; id: string; channel: ContactChannel; at: string; status: LeadContact["status"]; text: string };

/** Canales por los que la app puede enviar (WhatsApp del negocio y Gmail). */
export const REPLY_CHANNELS: readonly ContactChannel[] = ["whatsapp", "email"];
export const canReplyVia = (channel: ContactChannel) => REPLY_CHANNELS.includes(channel);

const REPLY_PREFIX = /^Respuesta:\s*/i;
const SYNC_MARKER = "[Leadta WhatsApp sync]";

/** Texto completo de una respuesta recibida: las notas sin el prefijo "Respuesta:". */
export const replyText = (contact: Pick<LeadContact, "notes">) => (contact.notes ?? "").split(SYNC_MARKER)[0].replace(REPLY_PREFIX, "").trim();

/** Un email enviado se registra como "Asunto\n\ncuerpo". */
export function splitEmailLog(message: string) {
  const [subject = "", ...rest] = message.split("\n\n");
  return rest.length ? { subject: subject.trim(), text: rest.join("\n\n").trim() } : { subject: "", text: message.trim() };
}

/** Cronológico (más viejo primero). Contactos sin texto de envío ni respuesta (reuniones, ganado, perdido…) quedan como eventos. */
export function buildThread(contacts: readonly LeadContact[]): ThreadEntry[] {
  return [...contacts]
    .sort((a, b) => Date.parse(a.contactedAt) - Date.parse(b.contactedAt) || a.id.localeCompare(b.id))
    .map((contact): ThreadEntry => {
      const base = { id: contact.id, channel: contact.channel, at: contact.contactedAt };
      if (contact.status === "replied") return { ...base, kind: "in", subject: "", text: replyText(contact) };
      if (contact.status === "contacted" && contact.message.trim()) {
        const { subject, text } = contact.channel === "email" ? splitEmailLog(contact.message) : { subject: "", text: contact.message.trim() };
        return { ...base, kind: "out", subject, text };
      }
      return { ...base, kind: "event", status: contact.status, text: contact.message.trim() };
    });
}

/** Asunto sugerido para contestar por email: "Re: " + el del último email del hilo. */
export function suggestedSubject(thread: readonly ThreadEntry[]) {
  for (let index = thread.length - 1; index >= 0; index -= 1) {
    const entry = thread[index];
    if (entry.kind === "out" && entry.channel === "email" && entry.subject) return /^re:/i.test(entry.subject) ? entry.subject : `Re: ${entry.subject}`;
  }
  return "";
}
