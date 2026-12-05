import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { findMcpMarketplaceItem, findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";
import { listCustomMcpConnectionsForManagement, getCustomMcpCredentials, RECORD_ID } from "@/lib/server/mcp/custom-connections";
import { listCustomMcpServerTools } from "@/lib/server/mcp/custom-chat";
import { rateLimited } from "@/lib/server/rate-limit";

/** Listing reads the per-instance tool cache first; only a cache miss or an explicit retry reaches the remote server. */
const LIST_RATE = { max: 30, windowMs: 60_000 } as const;
const FRESH_RATE = { max: 6, windowMs: 60_000 } as const;
/** Whole request (credential refresh included): the client always gets an answer. Each remote server also has its own 3 s deadline. */
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_TOOLS = 100;
const MAX_DESCRIPTION_CHARS = 200;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * GET /api/integrations/mcp-marketplace/[id]/tools?scope=account|business[&businessId=][&refresh=1]
 * Real tools of the CALLER's own connection to a catalog server (read-only listing, nothing is executed).
 * The connection is looked up by catalog URL among the caller's connections only, and credentials go through the same
 * plan / role / enabled checks as Leadtita (a seller on a business connection only sees read-only tools).
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  let user;
  try { user = (await getCurrentUser(request))?.user ?? null; } catch { user = null; }
  if (!user) return json({ error: "sign_in_required" }, 401);
  const { id } = await context.params;
  const item = findMcpMarketplaceItem(id);
  if (!item) return json({ error: "unknown_server" }, 404);
  const params = new URL(request.url).searchParams;
  const scope = params.get("scope");
  const requestedBusiness = params.get("businessId");
  if (scope !== "account" && scope !== "business") return json({ error: "invalid_request" }, 400);
  if (requestedBusiness !== null && !RECORD_ID.test(requestedBusiness)) return json({ error: "invalid_request" }, 400);
  const fresh = params.get("refresh") === "1";
  if (rateLimited(`mcp-tools:${user.id}`, LIST_RATE.max, LIST_RATE.windowMs) || (fresh && rateLimited(`mcp-tools-fresh:${user.id}`, FRESH_RATE.max, FRESH_RATE.windowMs))) return json({ error: "rate_limited" }, 429);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Marketplace tool listing timed out.")), REQUEST_TIMEOUT_MS);
  try {
    const listed = await listCustomMcpConnectionsForManagement(user.id);
    const active = listed.businessScope;
    if (scope === "business" && (!active || (requestedBusiness !== null && requestedBusiness !== active.businessId))) return json({ error: "business_changed" }, 409);
    const connection = listed.connections.find((candidate) => candidate.scope === scope && findMcpMarketplaceItemByUrl(candidate.url)?.id === item.id);
    if (!connection || connection.status !== "active") return json({ error: "not_connected" }, 404);
    const credentials = await getCustomMcpCredentials(user.id, connection.id, scope === "business" ? active?.businessId : undefined, active ?? undefined);
    if (!credentials) return json({ error: "not_connected" }, 404);
    const result = await listCustomMcpServerTools(connection, credentials, controller.signal, fresh);
    if (!result) return json({ error: "unavailable" }, 502);
    const tools = result.tools.slice(0, MAX_TOOLS).map((tool) => ({
      name: tool.operation,
      ...(tool.description ? { description: tool.description.length > MAX_DESCRIPTION_CHARS ? `${tool.description.slice(0, MAX_DESCRIPTION_CHARS - 1).trimEnd()}…` : tool.description } : {}),
      readOnly: tool.readOnly,
    }));
    return json({ scope, restricted: result.restricted, truncated: result.tools.length > tools.length, tools });
  } catch (error) {
    console.error("MCP marketplace tool listing failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "service_unavailable" }, 503);
  } finally { clearTimeout(timer); }
}
