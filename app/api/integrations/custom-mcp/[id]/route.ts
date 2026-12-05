import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { deleteCustomMcpConnection, setCustomMcpConnectionEnabled } from "@/lib/server/mcp/custom-connections";
import { sameOrigin } from "@/app/api/integrations/google/_shared";

export async function DELETE(request: Request, context: RouteContext<"/api/integrations/custom-mcp/[id]">) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  const { id } = await context.params;
  try {
    if (await deleteCustomMcpConnection(user.id, id, "account")) return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    const active = await resolveBusinessScope(user.id);
    const deleted = active.businessId && active.role === "owner"
      ? await deleteCustomMcpConnection(active.ownerUserId ?? user.id, id, "business", active.businessId)
      : false;
    return deleted ? new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    console.error("Custom MCP connection delete failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }
}

export async function PATCH(request: Request, context: RouteContext<"/api/integrations/custom-mcp/[id]">) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }
  if (!body || typeof body !== "object" || typeof (body as { enabled?: unknown }).enabled !== "boolean") return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const { id } = await context.params;
  try {
    const enabled = (body as { enabled: boolean }).enabled;
    if (await setCustomMcpConnectionEnabled(user.id, id, "account", undefined, enabled)) return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
    const active = await resolveBusinessScope(user.id);
    const updated = active.businessId && active.role === "owner"
      ? await setCustomMcpConnectionEnabled(user.id, id, "business", active.businessId, enabled)
      : false;
    return updated ? NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    console.error("Custom MCP connection update failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }
}
