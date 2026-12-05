import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { getBusiness } from "@/lib/server/workspace/repository";
import { canManageBusinessMcp, listCustomMcpConnectionsForManagement } from "@/lib/server/mcp/custom-connections";
import { connectCustomMcp } from "@/lib/server/mcp/custom-connect";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { resolveLocale } from "@/lib/server/locale";
import { rateLimited } from "@/lib/server/rate-limit";

/** Connecting does outbound network work (DNS, MCP handshake, OAuth discovery): per user, per instance, shared with the marketplace route. */
const CONNECT_RATE = { max: 10, windowMs: 60_000 } as const;

const noStore = (response: NextResponse) => { response.headers.set("Cache-Control", "no-store"); return response; };
const json = (body: unknown, status = 200) => noStore(NextResponse.json(body, { status }));

async function userOf(request: Request) {
  try { return (await getCurrentUser(request))?.user ?? null; }
  catch { return null; }
}

export async function GET(request: Request) {
  const user = await userOf(request);
  if (!user) return json({ error: "sign_in_required" }, 401);
  try {
    const active = await resolveBusinessScope(user.id);
    const activeOwnerId = active.ownerUserId ?? user.id;
    const [listed, businessRecord] = await Promise.all([
      listCustomMcpConnectionsForManagement(user.id, active.businessId),
      active.businessId ? getBusiness(activeOwnerId, active.businessId) : Promise.resolve(null),
    ]);
    const business = active.businessId ? {
      id: active.businessId,
      ...(businessRecord?.name ? { name: businessRecord.name } : {}),
      canManage: canManageBusinessMcp(active.role),
      hasActivePlan: listed.businessHasActivePlan,
    } : null;
    return json({
      hasActivePlan: listed.accountHasActivePlan,
      connections: listed.connections,
      business,
    });
  } catch (error) {
    console.error("Custom MCP connections list failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "service_unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "invalid_origin" }, 403);
  const user = await userOf(request);
  if (!user) return json({ error: "sign_in_required" }, 401);
  if (rateLimited(`custom-mcp-connect:${user.id}`, CONNECT_RATE.max, CONNECT_RATE.windowMs)) return json({ error: "rate_limited" }, 429);
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 12_000) return json({ error: "invalid_request" }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "invalid_request" }, 400); }
  const { status, body: result } = await connectCustomMcp({ user, locale: resolveLocale(request), body });
  return json(result, status);
}
