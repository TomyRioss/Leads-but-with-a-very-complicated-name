import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { auth, extractWWWAuthenticateParams, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/client";
import { consumeCustomMcpOAuthState, findCustomMcpConnection, saveCustomMcpOAuthState, updateCustomMcpAuthData, type CustomMcpAuthData, type CustomMcpRow, type CustomMcpScope } from "@/lib/server/mcp/custom-connections";
import { normalizeCustomMcpUrl, safeMcpFetch, validatePublicMcpUrl, openCustomMcp } from "@/lib/server/mcp/custom-transport";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

/** Páginas internas a las que puede volver el callback (ruta sin "/" inicial, sin query). */
export const RETURN_PATH = /^(integraciones|conectores(\/marketplace(\/[a-z0-9-]{1,40})?)?)$/;
const OAUTH_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 60_000;
const refreshFlights = new Map<string, Promise<{ token: string; data: CustomMcpAuthData; changed: boolean } | null>>();

function stateKey() {
  const secret = process.env.EMAIL_VERIFICATION_SECRET || process.env.POCKETBASE_SUPERUSER_PASSWORD;
  if (!secret) throw new Error("No server secret configured for custom MCP OAuth state.");
  return createHmac("sha256", secret).update("leadta:custom-mcp-oauth-state:v1").digest();
}

type OAuthStatePayload = { actorId: string; connectionId: string; scope: CustomMcpScope; businessId: string; activeBusinessId: string; locale: "es" | "en"; expiresAt: number; returnTo?: string };

function makeState(payload: OAuthStatePayload) {
  const body = Buffer.from(JSON.stringify({ ...payload, n: randomBytes(18).toString("base64url") })).toString("base64url");
  const signature = createHmac("sha256", stateKey()).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function readState(value: string): OAuthStatePayload | null {
  const [body, signature, ...rest] = value.split(".");
  if (!body || !signature || rest.length) return null;
  const expected = Buffer.from(createHmac("sha256", stateKey()).update(body).digest("base64url"));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as OAuthStatePayload & { n?: unknown };
    if (typeof parsed.actorId !== "string" || typeof parsed.connectionId !== "string" || !["account", "business"].includes(parsed.scope) || typeof parsed.businessId !== "string" || typeof parsed.activeBusinessId !== "string" || !["es", "en"].includes(parsed.locale) || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now() || typeof parsed.n !== "string" || (parsed.returnTo !== undefined && (typeof parsed.returnTo !== "string" || !RETURN_PATH.test(parsed.returnTo)))) return null;
    return parsed;
  } catch { return null; }
}

function callbackUrl() {
  const configured = process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : "http://localhost:3000");
  const origin = new URL(configured);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost" && origin.hostname !== "127.0.0.1") throw new Error("APP_URL must use HTTPS for custom MCP OAuth.");
  return new URL("/api/integrations/custom-mcp/callback", origin).toString();
}

async function oauthChallenge(url: string) {
  try {
    const response = await safeMcpFetch(url, { method: "GET", headers: { Accept: "application/json, text/event-stream" } });
    try {
      if (response.status !== 401 && response.status !== 403) return {};
      const challenge = extractWWWAuthenticateParams(response);
      return {
        ...(challenge.resourceMetadataUrl ? { resourceMetadataUrl: challenge.resourceMetadataUrl } : {}),
        ...(challenge.scope ? { scope: challenge.scope } : {}),
      };
    } finally { await response.body?.cancel().catch(() => undefined); }
  } catch { return {}; }
}

export function customMcpClientMetadataUrl() {
  const callback = new URL(callbackUrl());
  return callback.protocol === "https:" ? new URL("/api/integrations/custom-mcp/client-metadata", callback.origin).toString() : undefined;
}

export function customMcpClientMetadataDocument() {
  const callback = callbackUrl();
  const origin = new URL(callback).origin;
  const clientId = customMcpClientMetadataUrl();
  return {
    ...(clientId ? { client_id: clientId } : {}),
    client_name: "Leadta custom MCP",
    client_uri: origin,
    redirect_uris: [callback],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

function clientProvider(input: {
  redirectUrl: string; initial: CustomMcpAuthData; onSave: (next: CustomMcpAuthData) => void;
  stateValue?: string; redirectCapture?: (url: URL) => void;
}): OAuthClientProvider {
  let stored = { ...input.initial };
  const save = (patch: Partial<CustomMcpAuthData>) => {
    stored = { ...stored, ...patch };
    input.onSave(stored);
  };
  return {
    get redirectUrl() { return input.redirectUrl; },
    ...(customMcpClientMetadataUrl() ? { clientMetadataUrl: customMcpClientMetadataUrl() } : {}),
    clientMetadata: {
      client_name: "Leadta custom MCP",
      redirect_uris: [input.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => input.stateValue ?? stored.oauthState ?? "",
    clientInformation: () => {
      if (stored.clientInformation) return stored.clientInformation as never;
      if (!stored.clientId) return undefined;
      return {
        client_id: stored.clientId,
        ...(stored.clientSecret ? { client_secret: stored.clientSecret } : { token_endpoint_auth_method: "none" }),
      } as never;
    },
    saveClientInformation: (clientInformation) => save({ clientInformation: clientInformation as unknown as Record<string, unknown> }),
    tokens: () => stored.tokens as never,
    saveTokens: (tokens) => {
      const token = tokens as unknown as Record<string, unknown>;
      const expiresIn = typeof token.expires_in === "number" ? token.expires_in : 3600;
      save({ tokens: { ...token, refresh_token: token.refresh_token ?? stored.tokens?.refresh_token, expires_at_ms: Date.now() + expiresIn * 1000 } });
    },
    redirectToAuthorization: (url) => { input.redirectCapture?.(url); },
    saveCodeVerifier: (verifier) => save({ verifier }),
    codeVerifier: () => stored.verifier ?? "",
    saveDiscoveryState: (state) => save({ discoveryState: state as unknown as Record<string, unknown> }),
    discoveryState: () => stored.discoveryState as OAuthDiscoveryState | undefined,
    validateResourceURL: async (serverUrl, resource) => {
      const server = new URL(normalizeCustomMcpUrl(String(serverUrl)));
      if (resource) {
        const candidate = new URL(resource);
        if (candidate.origin !== server.origin || candidate.pathname.replace(/\/$/, "") !== server.pathname.replace(/\/$/, "") || candidate.search || candidate.hash || candidate.username || candidate.password) throw new Error("OAuth resource does not match the configured MCP server.");
        return candidate;
      }
      return server;
    },
    invalidateCredentials: (scope) => {
      if (scope === "all" || scope === "tokens") save({ tokens: undefined });
      if (scope === "all" || scope === "client") save({ clientInformation: undefined });
      if (scope === "all" || scope === "verifier") save({ verifier: undefined });
      if (scope === "all" || scope === "discovery") save({ discoveryState: undefined });
    },
  };
}

export async function startCustomMcpOAuth(row: CustomMcpRow, initial: CustomMcpAuthData) {
  const actorId = initial.oauthActor ?? row.user;
  const active = await resolveBusinessScope(actorId);
  const activeBusinessId = initial.oauthActiveBusinessId ?? "";
  if (active.businessId !== activeBusinessId || !(await hasActivePlan(row.user))) throw new Error("Custom MCP plan or active business changed.");
  if (row.scope === "account" && actorId !== row.user) throw new Error("Account MCP connections are private to their user.");
  if (row.scope === "business" && (active.role !== "owner" || (active.ownerUserId ?? actorId) !== row.user || row.business !== active.businessId || initial.oauthBusinessId !== active.businessId)) throw new Error("Only the business owner can connect a business MCP server.");
  const expiresAt = Date.now() + OAUTH_TTL_MS;
  const stateData: OAuthStatePayload = {
    actorId: initial.oauthActor ?? row.user,
    connectionId: row.id,
    scope: initial.oauthScope ?? row.scope,
    businessId: initial.oauthBusinessId ?? row.business ?? "",
    activeBusinessId: initial.oauthActiveBusinessId ?? "",
    locale: initial.oauthLocale ?? "es",
    expiresAt,
    ...(initial.oauthReturn ? { returnTo: initial.oauthReturn } : {}),
  };
  const state = makeState(stateData);
  let next: CustomMcpAuthData = { ...initial, oauthState: state, oauthStateExpiresAt: expiresAt, tokens: undefined };
  let authorizationUrl = "";
  const provider = clientProvider({
    redirectUrl: callbackUrl(), initial: next, stateValue: state,
    onSave: (data) => { next = data; },
    redirectCapture: (url) => { authorizationUrl = url.toString(); },
  });
  await auth(provider, { serverUrl: normalizeCustomMcpUrl(row.url), fetchFn: safeMcpFetch, ...(await oauthChallenge(row.url)) });
  if (!authorizationUrl) throw new Error("MCP OAuth did not produce an authorization URL.");
  const authUrl = new URL(await validatePublicMcpUrl(authorizationUrl));
  if (authUrl.protocol !== "https:" || authUrl.username || authUrl.password || authUrl.hash) throw new Error("MCP OAuth authorization URL must use public HTTPS.");
  const latest = await resolveBusinessScope(actorId);
  if (latest.businessId !== activeBusinessId || !(await hasActivePlan(row.user)) || (row.scope === "business" && (latest.role !== "owner" || (latest.ownerUserId ?? actorId) !== row.user))) throw new Error("Custom MCP plan or active business changed.");
  if (!(await findCustomMcpConnection(row.user, row.id, row.scope, row.scope === "business" ? row.business : undefined))) throw new Error("Custom MCP connection was removed.");
  await saveCustomMcpOAuthState(stateData.actorId, row.id, createHash("sha256").update(state).digest("hex"), expiresAt);
  await updateCustomMcpAuthData(row, next);
  return authUrl.toString();
}

export function customMcpOAuthLocale(value: string): "es" | "en" {
  return readState(value)?.locale ?? "es";
}

/** Página a la que vuelve el callback: "integraciones" por defecto, o la del marketplace si el flujo nació ahí. */
export function customMcpOAuthReturn(value: string): string {
  return readState(value)?.returnTo ?? "integraciones";
}

export async function completeCustomMcpOAuth(input: { actorId: string; state: string; code: string; iss?: string }) {
  const state = readState(input.state);
  if (!state || state.actorId !== input.actorId) return false;
  const current = await resolveBusinessScope(state.actorId);
  if (current.businessId !== state.activeBusinessId) return false;
  let ownerId = state.actorId;
  if (state.scope === "business") {
    if (!state.businessId || current.businessId !== state.businessId) return false;
    if (current.role !== "owner") return false;
    ownerId = current.ownerUserId ?? state.actorId;
  }
  if (!(await hasActivePlan(ownerId))) return false;
  if (!await consumeCustomMcpOAuthState(state.actorId, state.connectionId, createHash("sha256").update(input.state).digest("hex"))) return false;
  const row = await findCustomMcpConnection(ownerId, state.connectionId, state.scope, state.scope === "business" ? state.businessId : undefined);
  if (!row || row.auth_mode !== "oauth") return false;
  const { decryptCustomMcpData } = await import("@/lib/server/mcp/custom-connections");
  const data = decryptCustomMcpData(row.auth_data_enc);
  if (data.oauthState !== input.state || !data.oauthStateExpiresAt || data.oauthStateExpiresAt <= Date.now() || data.oauthActor !== state.actorId || data.oauthScope !== state.scope || data.oauthBusinessId !== state.businessId || data.oauthActiveBusinessId !== state.activeBusinessId) return false;
  // State was claimed atomically before contacting the authorization server. A replay cannot redeem the code again.
  const pending = { ...data, oauthState: undefined, oauthStateExpiresAt: undefined };
  await updateCustomMcpAuthData(row, pending);
  let next: CustomMcpAuthData = pending;
  const provider = clientProvider({ redirectUrl: callbackUrl(), initial: pending, onSave: (saved) => { next = saved; } });
  const result = await auth(provider, {
    serverUrl: normalizeCustomMcpUrl(row.url),
    authorizationCode: input.code,
    ...(input.iss ? { iss: input.iss } : {}),
    fetchFn: safeMcpFetch,
    ...(await oauthChallenge(row.url)),
  });
  if (result !== "AUTHORIZED") return false;
  const latestScope = await resolveBusinessScope(state.actorId);
  if (latestScope.businessId !== state.activeBusinessId || !(await hasActivePlan(ownerId)) || (state.scope === "business" && (latestScope.ownerUserId !== ownerId || latestScope.role !== "owner"))) return false;
  if (!(await findCustomMcpConnection(ownerId, row.id, state.scope, state.scope === "business" ? state.businessId : undefined))) return false;
  const accessToken = next.tokens?.access_token;
  if (typeof accessToken !== "string") return false;
  const mcp = await openCustomMcp({ url: row.url, token: accessToken });
  await mcp.close();
  const finalScope = await resolveBusinessScope(state.actorId);
  const finalBusinessAllowed = state.scope !== "business" || finalScope.businessId === state.businessId && finalScope.role === "owner" && (finalScope.ownerUserId ?? state.actorId) === ownerId;
  if (finalScope.businessId !== state.activeBusinessId || !finalBusinessAllowed || !(await hasActivePlan(ownerId)) || !(await findCustomMcpConnection(ownerId, row.id, state.scope, state.scope === "business" ? state.businessId : undefined))) return false;
  await updateCustomMcpAuthData(row, { ...next, refreshFailure: undefined });
  return true;
}

const REFRESH_BACKOFF_BASE_MS = 60_000;
const REFRESH_BACKOFF_MAX_MS = 60 * 60_000;

/**
 * Records a failed refresh (count + next allowed attempt) inside the encrypted auth data; no schema change.
 * Skipped if the row changed meanwhile (the user reconnected, or another instance already refreshed).
 */
async function markRefreshFailure(row: CustomMcpRow, data: CustomMcpAuthData) {
  try {
    const count = (data.refreshFailure?.count ?? 0) + 1;
    const retryAtMs = Date.now() + Math.min(REFRESH_BACKOFF_BASE_MS * 2 ** (count - 1), REFRESH_BACKOFF_MAX_MS);
    const latest = await findCustomMcpConnection(row.user, row.id, row.scope, row.scope === "business" ? row.business : undefined);
    if (!latest || latest.auth_data_enc !== row.auth_data_enc) return;
    await updateCustomMcpAuthData(latest, { ...data, refreshFailure: { count, retryAtMs } });
  } catch { /* the mark is best effort; the next attempt retries */ }
}

export async function refreshCustomMcpCredentials(row: CustomMcpRow, data: CustomMcpAuthData): Promise<{ token: string; data: CustomMcpAuthData; changed: boolean } | null> {
  const token = data.tokens?.access_token;
  const expires = data.tokens?.expires_at_ms;
  if (typeof token === "string" && (typeof expires !== "number" || expires > Date.now() + REFRESH_MARGIN_MS)) return { token, data, changed: false };
  if (!data.tokens?.refresh_token) return null;
  // Backoff after failures: no network call to the authorization server until the retry time.
  if (data.refreshFailure && data.refreshFailure.retryAtMs > Date.now()) return null;
  const existing = refreshFlights.get(row.id);
  if (existing) return existing;
  const flight = (async () => {
    let next = data;
    const provider = clientProvider({ redirectUrl: callbackUrl(), initial: data, onSave: (saved) => { next = saved; } });
    try {
      const result = await auth(provider, { serverUrl: normalizeCustomMcpUrl(row.url), fetchFn: safeMcpFetch, ...(await oauthChallenge(row.url)) });
      const refreshed = next.tokens?.access_token;
      if (result !== "AUTHORIZED" || typeof refreshed !== "string") { await markRefreshFailure(row, data); return null; }
      return { token: refreshed, data: { ...next, refreshFailure: undefined }, changed: true };
    } catch (error) {
      console.error("Custom MCP OAuth refresh failed", row.id, error instanceof Error ? error.name : "unknown");
      await markRefreshFailure(row, data);
      return null;
    }
  })().finally(() => refreshFlights.delete(row.id));
  refreshFlights.set(row.id, flight);
  return flight;
}
