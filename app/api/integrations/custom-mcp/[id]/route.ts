import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { canManageBusinessMcp, CustomMcpIconUnsupportedError, deleteCustomMcpConnection, updateCustomMcpConnection, type CustomMcpPatch } from "@/lib/server/mcp/custom-connections";
import { normalizeIconInput } from "@/lib/mcp-icon";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { rateLimited } from "@/lib/server/rate-limit";

/** Edits and removals are cheap but write to PocketBase: per user, per instance. */
const MANAGE_RATE = { max: 40, windowMs: 60_000 } as const;
const noStore = { "Cache-Control": "no-store" };
const CONTROL = /[\u0000-\u001f\u007f]/;

async function userOf(request: Request) {
  try { return (await getCurrentUser(request))?.user ?? null; } catch { return null; }
}

export async function DELETE(request: Request, context: RouteContext<"/api/integrations/custom-mcp/[id]">) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  const user = await userOf(request);
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  if (rateLimited(`custom-mcp-manage:${user.id}`, MANAGE_RATE.max, MANAGE_RATE.windowMs)) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const { id } = await context.params;
  try {
    if (await deleteCustomMcpConnection(user.id, id, "account")) return new NextResponse(null, { status: 204, headers: noStore });
    const active = await resolveBusinessScope(user.id);
    const deleted = active.businessId && canManageBusinessMcp(active.role)
      ? await deleteCustomMcpConnection(active.ownerUserId ?? user.id, id, "business", active.businessId)
      : false;
    return deleted ? new NextResponse(null, { status: 204, headers: noStore }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    console.error("Custom MCP connection delete failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }
}

/** Body: any of { enabled: boolean, name: string, icon: string | null } (icon: https URL or small image data URL; null restores the site logo). */
export async function PATCH(request: Request, context: RouteContext<"/api/integrations/custom-mcp/[id]">) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  const user = await userOf(request);
  if (!user) return NextResponse.json({ error: "sign_in_required" }, { status: 401 });
  if (rateLimited(`custom-mcp-manage:${user.id}`, MANAGE_RATE.max, MANAGE_RATE.windowMs)) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 40_000) return NextResponse.json({ error: "invalid_request" }, { status: 413 });
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    body = parsed as Record<string, unknown>;
  } catch { return NextResponse.json({ error: "invalid_request" }, { status: 400 }); }

  const patch: CustomMcpPatch = {};
  if (body.enabled !== undefined) { if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "invalid_request" }, { status: 400 }); patch.enabled = body.enabled; }
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80 || CONTROL.test(name)) return NextResponse.json({ error: "invalid_name" }, { status: 400 });
    patch.name = name;
  }
  if (body.icon !== undefined) {
    const icon = normalizeIconInput(body.icon);
    if (!icon.ok) return NextResponse.json({ error: "invalid_icon" }, { status: 400 });
    patch.icon = icon.value;
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const { id } = await context.params;
  try {
    const updated = await updateCustomMcpConnection(user.id, id, patch);
    return updated ? NextResponse.json(updated, { headers: noStore }) : NextResponse.json({ error: "not_found" }, { status: 404 });
  } catch (error) {
    if (error instanceof CustomMcpIconUnsupportedError) return NextResponse.json({ error: "icon_unavailable" }, { status: 503 });
    console.error("Custom MCP connection update failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "service_unavailable" }, { status: 503 });
  }
}
