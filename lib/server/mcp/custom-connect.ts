import "server-only";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { createCustomMcpConnection, CustomMcpLimitError, deleteCustomMcpConnection, getCustomMcpCredentials, canManageBusinessMcp, getOwnedCustomMcpRows, purgeAbandonedCustomMcp, type CustomMcpAuthMode, type CustomMcpScope } from "@/lib/server/mcp/custom-connections";
import { startCustomMcpOAuth } from "@/lib/server/mcp/custom-oauth";
import { CustomMcpUrlError, openCustomMcp } from "@/lib/server/mcp/custom-transport";
import { findMcpMarketplaceItemByUrl } from "@/lib/mcp-marketplace";

export type ConnectCustomMcpResult = { status: number; body: Record<string, unknown> };
export type ConnectCustomMcpOptions = {
  user: { id: string };
  locale: "es" | "en";
  /** Cuerpo ya parseado como objeto JSON; los campos se validan acá. */
  body: Record<string, unknown>;
  /** Catálogo: rechaza (409) una segunda conexión al mismo servidor en el mismo alcance. */
  marketplaceId?: string;
  /** Adónde vuelve el OAuth: ruta interna sin "/" inicial (ver RETURN_PATH). */
  returnTo?: string;
};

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

/**
 * Crea una conexión MCP y, si es OAuth, devuelve la URL de autorización. Lo comparten "MCP personalizados" y el marketplace:
 * mismas reglas de plan, alcance, dueño del negocio, tope de conexiones y verificación de que el servidor responde.
 */
export async function connectCustomMcp({ user, locale, body, marketplaceId, returnTo }: ConnectCustomMcpOptions): Promise<ConnectCustomMcpResult> {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const scope = body.scope;
  const authMode = body.authMode;
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!name || name.length > 80 || !url || url.length > 2048 || !["account", "business"].includes(String(scope)) || !["none", "token", "oauth"].includes(String(authMode))) return { status: 400, body: { error: "invalid_request" } };
  const active = await resolveBusinessScope(user.id).catch(() => null);
  if (!active) return { status: 503, body: { error: "service_unavailable" } };

  let ownerId = user.id;
  let businessId: string | undefined;
  if (scope === "business") {
    if (typeof body.businessId !== "string" || !body.businessId || body.businessId !== active.businessId) return { status: 409, body: { error: "business_changed" } };
    if (!canManageBusinessMcp(active.role)) return { status: 403, body: { error: "forbidden" } };
    ownerId = active.ownerUserId ?? user.id;
    businessId = active.businessId;
  }
  try {
    if (!(await hasActivePlan(ownerId))) return { status: 403, body: { error: "plan_required" } };
  } catch { return { status: 503, body: { error: "service_unavailable" } }; }

  let authData: { token?: string; clientId?: string; clientSecret?: string } = {};
  if (authMode === "token") {
    if (typeof body.token !== "string" || !body.token.trim() || body.token.length > 4096) return { status: 400, body: { error: "invalid_request" } };
    authData.token = body.token.trim();
  } else if (authMode === "oauth") {
    if (body.clientId !== undefined && (typeof body.clientId !== "string" || !body.clientId.trim() || body.clientId.length > 500)) return { status: 400, body: { error: "invalid_request" } };
    if (body.clientSecret !== undefined && (typeof body.clientSecret !== "string" || !body.clientSecret || body.clientSecret.length > 2000 || !body.clientId)) return { status: 400, body: { error: "invalid_request" } };
    authData = {
      ...(typeof body.clientId === "string" ? { clientId: body.clientId.trim() } : {}),
      ...(typeof body.clientSecret === "string" ? { clientSecret: body.clientSecret } : {}),
    };
  } else if (body.token !== undefined || body.clientId !== undefined || body.clientSecret !== undefined) return { status: 400, body: { error: "invalid_request" } };

  // Un OAuth abandonado antes no cuenta como conexión: se descarta para no bloquear el nuevo intento (duplicado o tope).
  if (authMode === "oauth") await purgeAbandonedCustomMcp(ownerId, scope as CustomMcpScope, businessId, url).catch(() => undefined);
  if (marketplaceId) {
    try {
      const rows = await getOwnedCustomMcpRows(ownerId, scope as CustomMcpScope, businessId);
      if (rows.some((row) => findMcpMarketplaceItemByUrl(row.url)?.id === marketplaceId)) return { status: 409, body: { error: "already_connected" } };
    } catch { return { status: 503, body: { error: "service_unavailable" } }; }
  }

  let createdRowId = "";
  try {
    const created = await createCustomMcpConnection({ userId: ownerId, scope: scope as CustomMcpScope, ...(businessId ? { businessId } : {}), name, url, authMode: authMode as CustomMcpAuthMode, authData });
    createdRowId = created.row.id;
    if (authMode === "oauth") {
      try {
        const authorizationUrl = await startCustomMcpOAuth(created.row, {
          ...authData,
          oauthFirst: true,
          oauthActor: user.id,
          oauthScope: scope as CustomMcpScope,
          oauthBusinessId: businessId ?? "",
          oauthActiveBusinessId: active.businessId,
          oauthLocale: locale,
          ...(returnTo ? { oauthReturn: returnTo } : {}),
        });
        return { status: 201, body: { authorizationUrl } };
      } catch (error) {
        await deleteCustomMcpConnection(ownerId, created.row.id, scope as CustomMcpScope, businessId).catch(() => false);
        const errorName = error instanceof Error ? error.name : "unknown";
        const rejection = registrationRejection(error);
        console.error("Custom MCP OAuth start failed", errorName, rejection ?? "");
        return { status: 502, body: { error: rejection ? "registration_rejected" : "oauth_unavailable" } };
      }
    }
    const credentials = await getCustomMcpCredentials(user.id, created.row.id, active.businessId, active);
    if (!credentials) throw new Error("MCP connection credentials could not be loaded.");
    const mcp = await openCustomMcp(credentials);
    await mcp.close();
    return { status: 201, body: { connection: created.connection } };
  } catch (error) {
    // A server that cannot initialize and list tools is not stored as a successful connection.
    if (createdRowId) await deleteCustomMcpConnection(ownerId, createdRowId, scope as CustomMcpScope, businessId).catch(() => false);
    if (error instanceof CustomMcpUrlError) return { status: 400, body: { error: "invalid_url" } };
    if (error instanceof CustomMcpLimitError) return { status: 409, body: { error: "connection_limit" } };
    console.error("Custom MCP connection create failed", error instanceof Error ? error.name : "unknown");
    return { status: 503, body: { error: "service_unavailable" } };
  }
}
