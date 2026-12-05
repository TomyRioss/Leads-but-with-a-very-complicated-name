import { getUserLead } from "@/lib/server/lead-suite";
import { canSendVia, contextOfScope } from "@/lib/server/teams/send-accounts";
import { isValidEmail } from "@/lib/server/google-gmail";
import { signPendingChange, type LeadSuiteAction } from "@/lib/server/lead-suite-agent";
import { getLeadWhatsApp, WHATSAPP_TEXT_MAX } from "@/lib/server/whatsapp";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import type { BusinessScope } from "@/lib/business-scope";

// Propuesta firmada de envío a UN lead (WhatsApp o Gmail): la misma que arma "Enviar" de los borradores de Leadtita
// (draft-send) y la respuesta directa desde "Respuestas recientes". Se ejecuta con confirmPendingChange, que aplica
// conexión por negocio, cuotas y registro del contacto. Solo leads del negocio activo.

const LEAD_ID = /^[a-zA-Z0-9]{15}$/;
const SUBJECT_MAX = 200;

export type SendProposalInput = { leadId: unknown; channel: "whatsapp" | "email"; subject?: unknown; text: unknown };
type PendingAction = Extract<LeadSuiteAction, { type: "pending_change" }>;
export type SendProposalResult = { ok: true; action: PendingAction } | { ok: false; status: number; error: string };

const fail = (status: number, error: string): SendProposalResult => ({ ok: false, status, error });

/**
 * `userId` = quien firma la propuesta (el actor: confirmPendingChange la verifica contra la sesión). Gmail / WhatsApp, y sus cuotas,
 * son del negocio: se consultan con el dueño (scope.userId) y el negocio del scope, nunca con el id del miembro.
 */
export async function proposeLeadSend(userId: string, scope: BusinessScope, input: SendProposalInput): Promise<SendProposalResult> {
  if (typeof input.leadId !== "string" || !LEAD_ID.test(input.leadId)
    || typeof input.text !== "string" || !input.text.trim() || input.text.length > WHATSAPP_TEXT_MAX) return fail(400, "invalid_request");
  const text = input.text.trim();
  const lead = await getUserLead(scope, input.leadId);
  if (!lead) return fail(404, "lead_not_found");

  if (input.channel === "email") {
    const subject = typeof input.subject === "string" ? input.subject.trim() : "";
    if (!subject || subject.length > SUBJECT_MAX) return fail(400, "invalid_request");
    if (!await canSendVia("email", contextOfScope(scope, lead.businessId || undefined)).catch(() => false)) return fail(409, "needs_gmail");
    const contact = await pocketBaseFetch<{ email?: string }>(`/api/collections/leads/records/${encodeURIComponent(lead.id)}?fields=email`);
    if (!contact.email || !isValidEmail(contact.email)) return fail(409, "recipient_missing");
    const extra = { to: contact.email, subject, body: text };
    const token = signPendingChange({ uid: userId, kind: "send_email", leadId: lead.id, leadName: lead.name, data: {}, extra });
    return { ok: true, action: { type: "pending_change", token, change: { kind: "send_email", leadName: lead.name, data: {}, extra } } };
  }

  if (!await canSendVia("whatsapp", contextOfScope(scope, lead.businessId || undefined)).catch(() => false)) return fail(409, "needs_whatsapp");
  const phone = await getLeadWhatsApp(scope.userId, lead.id);
  if (!phone) return fail(409, "recipient_missing");
  const rows = [{ leadId: lead.id, leadName: lead.name, phone, text }];
  const extra = { count: 1, skipped: 0, preview: `${lead.name} · ${text.slice(0, 60)}` };
  const token = signPendingChange({ uid: userId, kind: "send_whatsapp_batch", leadId: "", leadName: "", data: {}, extra, rows });
  return { ok: true, action: { type: "pending_change", token, change: { kind: "send_whatsapp_batch", leadName: "", data: {}, extra } } };
}
