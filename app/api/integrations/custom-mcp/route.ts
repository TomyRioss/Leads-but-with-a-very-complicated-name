import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { getBusiness } from "@/lib/server/workspace/repository";
import { createCustomMcpConnection, deleteCustomMcpConnection, listCustomMcpConnectionsForManagement, getCustomMcpCredentials, type CustomMcpAuthMode, type CustomMcpScope } from "@/lib/server/mcp/custom-connections";
import { startCustomMcpOAuth } from "@/lib/server/mcp/custom-oauth";
import { sameOrigin } from "@/app/api/integrations/google/_shared";
import { openCustomMcp } from "@/lib/server/mcp/custom-transport";
import { resolveLocale } from "@/lib/server/locale";

const noStore = (response: NextResponse) => { response.headers.set("Cache-Control", "no-store"); return response; };
const json = (body: unknown, status = 200) => noStore(NextResponse.json(body, { status }));

async function userOf(request: Request) {
  try { return (await getCurrentUser(request))?.user ?? null; }
  catch { return null; }
}

function registrationRejection(error: unknown) {
  if (!(error instanceof Error) || error.name !== "RegistrationRejectedError") return null;
  const { status, body } = error as Error & { status?: unknown; body?: unknown };
  let code = "";
  let description = "";
  try {
    const parsed = JSON.parse(String(body)) as Record<string, unknown>;
    if (typeof parsed.error === "string") code = parsed.error.slice(0, 60);
    if (typeof parsed.error_description === "string") description = parsed.error_description.slice(0, 200);
  } catch { /* non-JSON body is not logged */ }
  return { status: typeof status === "number" ? status : 0, error: code, error_description: description };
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
      canManage: active.role === "owner",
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
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 12_000) return json({ error: "invalid_request" }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "invalid_request" }, 400); }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const scope = body.scope;
  const authMode = body.authMode;
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!name || name.length > 80 || !url || url.length > 2048 || !["account", "business"].includes(String(scope)) || !["none", "token", "oauth"].includes(String(authMode))) return json({ error: "invalid_request" }, 400);
  const active = await resolveBusinessScope(user.id).catch(() => null);
  if (!active) return json({ error: "service_unavailable" }, 503);

  let ownerId = user.id;
  let businessId: string | undefined;
  if (scope === "business") {
    if (typeof body.businessId !== "string" || !body.businessId || body.businessId !== active.businessId) return json({ error: "business_changed" }, 409);
    if (active.role !== "owner") return json({ error: "forbidden" }, 403);
    ownerId = active.ownerUserId ?? user.id;
    businessId = active.businessId;
  }
  try {
    if (!(await hasActivePlan(ownerId))) return json({ error: "plan_required" }, 403);
  } catch { return json({ error: "service_unavailable" }, 503); }

  let authData: { token?: string; clientId?: string; clientSecret?: string } = {};
  if (authMode === "token") {
    if (typeof body.token !== "string" || !body.token.trim() || body.token.length > 4096) return json({ error: "invalid_request" }, 400);
    authData.token = body.token.trim();
  } else if (authMode === "oauth") {
    if (body.clientId !== undefined && (typeof body.clientId !== "string" || !body.clientId.trim() || body.clientId.length > 500)) return json({ error: "invalid_request" }, 400);
    if (body.clientSecret !== undefined && (typeof body.clientSecret !== "string" || !body.clientSecret || body.clientSecret.length > 2000 || !body.clientId)) return json({ error: "invalid_request" }, 400);
    authData = {
      ...(typeof body.clientId === "string" ? { clientId: body.clientId.trim() } : {}),
      ...(typeof body.clientSecret === "string" ? { clientSecret: body.clientSecret } : {}),
    };
  } else if (body.token !== undefined || body.clientId !== undefined || body.clientSecret !== undefined) return json({ error: "invalid_request" }, 400);

  let createdRowId = "";
  try {
    const created = await createCustomMcpConnection({ userId: ownerId, scope: scope as CustomMcpScope, ...(businessId ? { businessId } : {}), name, url, authMode: authMode as CustomMcpAuthMode, authData });
    createdRowId = created.row.id;
    if (authMode === "oauth") {
      try {
        const authorizationUrl = await startCustomMcpOAuth(created.row, {
          ...authData,
          oauthActor: user.id,
          oauthScope: scope as CustomMcpScope,
          oauthBusinessId: businessId ?? "",
          oauthActiveBusinessId: active.businessId,
          oauthLocale: resolveLocale(request),
        });
        return json({ authorizationUrl }, 201);
      } catch (error) {
        await deleteCustomMcpConnection(ownerId, created.row.id, scope as CustomMcpScope, businessId).catch(() => false);
        const name = error instanceof Error ? error.name : "unknown";
        const rejection = registrationRejection(error);
        console.error("Custom MCP OAuth start failed", name, rejection ?? "");
        return json({ error: rejection ? "registration_rejected" : "oauth_unavailable" }, 502);
      }
    }
    const credentials = await getCustomMcpCredentials(user.id, created.row.id, active.businessId);
    if (!credentials) throw new Error("MCP connection credentials could not be loaded.");
    const mcp = await openCustomMcp(credentials);
    await mcp.close();
    return json({ connection: created.connection }, 201);
  } catch (error) {
    // A server that cannot initialize and list tools is not stored as a successful connection.
    if (createdRowId) await deleteCustomMcpConnection(ownerId, createdRowId, scope as CustomMcpScope, businessId).catch(() => false);
    if (error instanceof Error && /URL|HTTPS|query|fragment/i.test(error.message)) return json({ error: "invalid_url" }, 400);
    if (error instanceof Error && /Connection limit reached/.test(error.message)) return json({ error: "connection_limit" }, 409);
    console.error("Custom MCP connection create failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "service_unavailable" }, 503);
  }
}
