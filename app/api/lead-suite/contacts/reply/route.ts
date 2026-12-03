import { NextResponse } from "next/server";
import { confirmPendingChange } from "@/lib/server/lead-suite-confirm";
import { proposeLeadSend } from "@/lib/server/lead-suite-send";
import { resolveLocale } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";
import { requireScope, serverError } from "../validate";

// Un envío de WhatsApp puede esperar el chequeo del número en el worker (hasta 30 s).
export const maxDuration = 60;
const MAX_BODY = 10_000;
// Respuestas a mano desde "Respuestas recientes": las cuotas mensuales/diarias siguen decidiendo el servidor; esto frena ráfagas.
const REPLY_RATE = { max: 20, windowMs: 60_000 } as const;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Responde a un lead desde su conversación (WhatsApp o Gmail). Mismo caso de uso que el envío de propuestas de Leadtita:
 * propuesta firmada del lead del negocio activo + confirmPendingChange (sesión de WhatsApp / Gmail del negocio, cuotas,
 * registro del contacto). Los errores salen como códigos estables para que la vista los traduzca.
 */
export async function POST(request: Request) {
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  if (rateLimited(`lead-reply:${auth.userId}`, REPLY_RATE.max, REPLY_RATE.windowMs)) return json({ error: "rate_limited", code: "rate_limited" }, 429);

  let body: { leadId?: unknown; channel?: unknown; subject?: unknown; text?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "invalid_request", code: "invalid_request" }, 413);
    body = JSON.parse(raw) ?? {};
  } catch {
    return json({ error: "invalid_request", code: "invalid_request" }, 400);
  }
  if (body.channel !== "whatsapp" && body.channel !== "email") return json({ error: "invalid_request", code: "invalid_request" }, 400);

  try {
    const proposal = await proposeLeadSend(auth.userId, auth.scope, { leadId: body.leadId, channel: body.channel, subject: body.subject, text: body.text });
    if (!proposal.ok) return json({ error: proposal.error, code: proposal.error }, proposal.status);
    // Sin "auto": es un clic explícito del usuario sobre un texto que él mismo escribió.
    const outcome = await confirmPendingChange({ id: auth.userId, credits: 0 }, { token: proposal.action.token }, { locale: resolveLocale(request) });
    if (!outcome.ok) {
      const code = outcome.code ?? "send_failed";
      return json({ error: code, code, ...outcome.extra }, outcome.status >= 400 ? outcome.status : 502);
    }
    const summary = (outcome.result as { summary?: { queued?: number; delivered?: number; failed?: number; limitReached?: boolean } }).summary ?? {};
    if (summary.limitReached) return json({ error: "gmail_quota", code: "gmail_quota" }, 429);
    const sent = body.channel === "whatsapp" ? Number(summary.queued ?? 0) > 0 : Number(summary.delivered ?? 0) > 0;
    if (!sent) return json({ error: "send_failed", code: "send_failed" }, 502);
    return json({ businessId: auth.scope.businessId, channel: body.channel, status: body.channel === "whatsapp" ? "queued" : "sent" });
  } catch (error) {
    return serverError(request, "reply send", error);
  }
}
