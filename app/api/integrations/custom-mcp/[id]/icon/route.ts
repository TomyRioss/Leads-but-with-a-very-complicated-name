import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { findViewableCustomMcp } from "@/lib/server/mcp/custom-connections";
import { resolveCustomMcpIcon } from "@/lib/server/mcp/custom-icon";
import { rateLimited } from "@/lib/server/rate-limit";

/** A page lists up to ~10 connections and reloads them on events; the cache below absorbs the outbound fetches. */
const ICON_RATE = { max: 120, windowMs: 60_000 } as const;
// The body is untrusted bytes served from our origin: never executable, never sniffed, never framed with scripts.
const SAFE = { "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin" };

/** Logo of a connection: its custom logo, else the favicon of the server host. 404 means "no logo": the UI shows its own icon. ?v= only busts the browser cache. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (rateLimited(`custom-mcp-icon:${user.id}`, ICON_RATE.max, ICON_RATE.windowMs)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  const { id } = await context.params;
  try {
    const row = await findViewableCustomMcp(user.id, id);
    if (!row) return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    const icon = await resolveCustomMcpIcon({ url: row.url, ...(row.icon ? { icon: row.icon } : {}) });
    if (!icon) return NextResponse.json({ error: "no_icon" }, { status: 404, headers: { "Cache-Control": "private, max-age=300", ...SAFE } });
    return new Response(icon.bytes as BodyInit, { headers: { "Content-Type": icon.type, "Content-Length": String(icon.bytes.byteLength), "Cache-Control": "private, max-age=3600", ...SAFE } });
  } catch (error) {
    console.error("Custom MCP icon failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
