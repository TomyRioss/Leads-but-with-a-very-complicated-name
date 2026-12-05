import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { disconnectCustomMcpSession } from "@/lib/server/mcp/custom-oauth";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { rateLimited } from "@/lib/server/rate-limit";

const noStore = { "Cache-Control": "no-store" };

/** Closes the OAuth session (revokes and forgets the tokens) but keeps the connection so it can sign in again. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401, headers: noStore });
  if (rateLimited(`custom-mcp-manage:${user.id}`, 40, 60_000)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: noStore });
  const { id } = await context.params;
  try {
    return (await disconnectCustomMcpSession(user.id, id))
      ? NextResponse.json({ status: "disconnected" }, { headers: noStore })
      : NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  } catch (error) {
    console.error("Custom MCP disconnect failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
