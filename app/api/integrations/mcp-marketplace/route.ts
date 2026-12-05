import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { connectCustomMcp } from "@/lib/server/mcp/custom-connect";
import { resolveLocale } from "@/lib/server/locale";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { findMcpMarketplaceItem } from "@/lib/mcp-marketplace";
import { rateLimited } from "@/lib/server/rate-limit";

/** Same bucket as POST /api/integrations/custom-mcp: both connect a server and do outbound network work. */
const CONNECT_RATE = { max: 10, windowMs: 60_000 } as const;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Conecta un servidor del catálogo curado (lib/mcp-marketplace.ts). La URL y el modo de auth salen SOLO del catálogo:
 * el cuerpo trae solo el id y el alcance (todos los del catálogo son OAuth de un click, sin claves). Después reutiliza el mismo caso de uso que
 * "MCP personalizados" (plan, dueño del negocio, tope, verificación). Desconectar y listar usan /api/integrations/custom-mcp.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "invalid_origin" }, 403);
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return json({ error: "sign_in_required" }, 401);
  if (rateLimited(`custom-mcp-connect:${user.id}`, CONNECT_RATE.max, CONNECT_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 8_000) return json({ error: "invalid_request" }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "invalid_request" }, 400); }
  const item = findMcpMarketplaceItem(body.id);
  if (!item) return json({ error: "unknown_server" }, 404);
  if (!["account", "business"].includes(String(body.scope))) return json({ error: "invalid_request" }, 400);
  const { status, body: result } = await connectCustomMcp({
    user,
    locale: resolveLocale(request),
    marketplaceId: item.id,
    returnTo: `conectores/marketplace/${item.id}`,
    body: {
      name: item.name,
      url: item.url,
      authMode: "oauth",
      scope: body.scope,
      ...(body.businessId !== undefined ? { businessId: body.businessId } : {}),
    },
  });
  return json(result, status);
}
