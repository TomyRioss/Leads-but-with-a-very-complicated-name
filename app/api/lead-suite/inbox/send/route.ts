import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/server/leadtita-conversations";
import { rateLimited } from "@/lib/server/rate-limit";
import { authorizeShared, sendAsSeller } from "@/lib/server/shared-whatsapp";
import { requireScope, serverError } from "../../contacts/validate";

// Un envío de WhatsApp puede esperar el chequeo del número en el worker (hasta 30 s).
export const maxDuration = 60;
const MAX_BODY = 10_000;
// "Tomar control": ráfagas por quien escribe y por número del vendedor (protege su cuenta de WhatsApp además de los topes diarios).
const ACTOR_RATE = { max: 20, windowMs: 60_000 } as const;
const SELLER_RATE = { max: 40, windowMs: 60_000 } as const;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Tomar control: dueño/admin responde un chat por el WhatsApp de un vendedor. Body { leadId, seller, text }.
 * Autoriza en el servidor en CADA envío: rol dueño/admin del negocio activo + el vendedor comparte "administración" en este momento.
 * 401 sin sesión | 403 forbidden (rol o ajuste) | 404 not_found / lead_not_found | 409 seller_whatsapp_offline | 429 rate_limited / cupos.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "forbidden", code: "forbidden" }, 403);
  const auth = await requireScope(request);
  if ("response" in auth) return auth.response;
  if (rateLimited(`take-control:${auth.userId}`, ACTOR_RATE.max, ACTOR_RATE.windowMs)) return json({ error: "rate_limited", code: "rate_limited" }, 429);

  let body: { leadId?: unknown; seller?: unknown; text?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "invalid_request", code: "invalid_request" }, 413);
    body = JSON.parse(raw) ?? {};
  } catch {
    return json({ error: "invalid_request", code: "invalid_request" }, 400);
  }
  if (typeof body.leadId !== "string" || typeof body.seller !== "string" || typeof body.text !== "string") return json({ error: "invalid_request", code: "invalid_request" }, 400);

  try {
    const access = await authorizeShared(auth.scope, body.seller, "manage");
    if (!access.ok) return json({ error: access.code, code: access.code }, access.status);
    if (rateLimited(`take-control-seller:${access.sellerId}`, SELLER_RATE.max, SELLER_RATE.windowMs)) return json({ error: "rate_limited", code: "rate_limited" }, 429);
    const outcome = await sendAsSeller(auth.scope, access, body.leadId, body.text);
    if (!outcome.ok) return json({ error: outcome.code, code: outcome.code }, outcome.status);
    return json({ businessId: access.businessId, channel: "whatsapp", status: outcome.status });
  } catch (error) {
    return serverError(request, "take control send", error);
  }
}
