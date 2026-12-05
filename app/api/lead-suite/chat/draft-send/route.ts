import { NextResponse } from "next/server";
import { getCurrentUser, withRefreshedSession } from "@/lib/server/auth";
import { getUserLead } from "@/lib/server/lead-suite";
import { proposeLeadSend } from "@/lib/server/lead-suite-send";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { isClientId, isConversationInactive } from "@/lib/server/leadtita-conversations";
import { signPendingChange, type LeadSuiteAction } from "@/lib/server/lead-suite-agent";
import { getLeadWhatsApp, WHATSAPP_BATCH_MAX } from "@/lib/server/whatsapp";
import { canSendVia, contextOfScope } from "@/lib/server/teams/send-accounts";
import { isPocketBaseConfigured } from "@/lib/server/pocketbase";

const MAX_BODY = 50_000;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return json({ error: "account_unavailable" }, 503);
  }
  if (!session) return json({ error: "unauthorized" }, 401);
  if (!isPocketBaseConfigured()) return json({ error: "account_unavailable" }, 503);

  let body: { conversationId?: unknown; leadId?: unknown; channel?: unknown; subject?: unknown; text?: unknown; items?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "invalid_request" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_request" }, 400);
  }

  if (!isClientId(body.conversationId) || (body.channel !== "whatsapp" && body.channel !== "email")) {
    return json({ error: "invalid_request" }, 400);
  }
  try {
    if (await isConversationInactive(session.user.id, body.conversationId)) return json({ error: "conversation_inactive" }, 410);
    // Solo leads del negocio activo: un id de otro negocio de la misma cuenta se trata como inexistente.
    const scope = await resolveBusinessScope(session.user.id);
    if (Array.isArray(body.items)) {
      if (body.channel !== "whatsapp" || !body.items.length || body.items.length > WHATSAPP_BATCH_MAX) return json({ error: "invalid_request" }, 400);
      const parsed = body.items.flatMap((raw) => {
        if (!raw || typeof raw !== "object") return [];
        const item = raw as Record<string, unknown>;
        return typeof item.leadId === "string" && /^[a-zA-Z0-9]{15}$/.test(item.leadId)
          && typeof item.text === "string" && item.text.trim() && item.text.length <= 1500
          ? [{ leadId: item.leadId, text: item.text.trim() }] : [];
      });
      if (parsed.length !== body.items.length || new Set(parsed.map((item) => item.leadId)).size !== parsed.length) return json({ error: "invalid_request" }, 400);
      // WhatsApp del negocio: la sesión y los contactos son del dueño, no de quien confirma.
      if (!await canSendVia("whatsapp", contextOfScope(scope)).catch(() => false)) return json({ error: "needs_whatsapp" }, 409);
      const candidates = await Promise.all(parsed.map(async (item) => {
        const lead = await getUserLead(scope, item.leadId);
        if (!lead) return null;
        const phone = await getLeadWhatsApp(scope.userId, lead.id);
        return phone ? { leadId: lead.id, leadName: lead.name, phone, text: item.text } : null;
      }));
      const rows = candidates.filter((row): row is NonNullable<typeof row> => Boolean(row));
      if (!rows.length) return json({ error: "recipient_missing" }, 409);
      const skipped = parsed.length - rows.length;
      const extra = { count: rows.length, skipped, preview: rows.map((row) => `${row.leadName} · ${row.text.slice(0, 60)}`).join("\n") };
      const token = signPendingChange({ uid: session.user.id, kind: "send_whatsapp_batch", leadId: "", leadName: "", data: {}, extra, rows });
      const action: LeadSuiteAction = { type: "pending_change", token, change: { kind: "send_whatsapp_batch", leadName: "", data: {}, extra } };
      return withRefreshedSession(json({ action, eligible: rows.length, skipped, leadIds: rows.map((row) => row.leadId) }), session.token);
    }
    const proposal = await proposeLeadSend(session.user.id, scope, { leadId: body.leadId, channel: body.channel, subject: body.subject, text: body.text });
    if (!proposal.ok) return json({ error: proposal.error }, proposal.status);
    return withRefreshedSession(json({ action: proposal.action }), session.token);
  } catch (error) {
    console.error("Lead Suite draft send proposal failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "proposal_unavailable" }, 503);
  }
}
