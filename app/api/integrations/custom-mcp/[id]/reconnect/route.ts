import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { reconnectCustomMcp, RETURN_PATH } from "@/lib/server/mcp/custom-oauth";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { resolveLocale } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";

/** Starting OAuth does outbound work (discovery, registration): same budget as connecting a server. */
const CONNECT_RATE = { max: 10, windowMs: 60_000 } as const;
const noStore = { "Cache-Control": "no-store" };

/** Body (optional): { switchAccount?: boolean, returnTo?: "conectores" | ... }. Returns { authorizationUrl } to redirect the browser to. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401, headers: noStore });
  if (rateLimited(`custom-mcp-connect:${user.id}`, CONNECT_RATE.max, CONNECT_RATE.windowMs)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: noStore });
  let body: Record<string, unknown> = {};
  try {
    const raw = await request.text();
    if (raw.length > 2_000) return NextResponse.json({ error: "invalid_request" }, { status: 413, headers: noStore });
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: noStore });
      body = parsed as Record<string, unknown>;
    }
  } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: noStore }); }
  if (body.switchAccount !== undefined && typeof body.switchAccount !== "boolean") return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: noStore });
  if (body.returnTo !== undefined && (typeof body.returnTo !== "string" || !RETURN_PATH.test(body.returnTo))) return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: noStore });
  const { id } = await context.params;
  const result = await reconnectCustomMcp({
    actorId: user.id, id, locale: resolveLocale(request),
    ...(typeof body.returnTo === "string" ? { returnTo: body.returnTo } : {}),
    ...(body.switchAccount === true ? { switchAccount: true } : {}),
  });
  return NextResponse.json(result.body, { status: result.status, headers: noStore });
}
