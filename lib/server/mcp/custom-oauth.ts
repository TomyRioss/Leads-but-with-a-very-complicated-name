import { createHash, randomBytes } from "node:crypto";
import { signData, verifyData } from "@/lib/server/secrets";
import { auth, extractWWWAuthenticateParams, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/client";
import { canManageBusinessMcp, consumeCustomMcpOAuthState, decryptCustomMcpData, findCustomMcpConnection, findManageableCustomMcp, deleteCustomMcpConnection, isAbandonedCustomMcpPending, saveCustomMcpOAuthState, updateCustomMcpAuthData, type CustomMcpAuthData, type CustomMcpRow, type CustomMcpScope } from "@/lib/server/mcp/custom-connections";
import { normalizeCustomMcpUrl, safeMcpFetch, validatePublicMcpUrl, openCustomMcp } from "@/lib/server/mcp/custom-transport";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { resolveBusinessScope } from "@/lib/server/workspace/active";

/** Páginas internas a las que puede volver el callback (ruta sin "/" inicial, sin query). */
export const RETURN_PATH = /^(integraciones|conectores(\/marketplace(\/[a-z0-9-]{1,40})?)?)$/;
const OAUTH_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 60_000;
const refreshFlights = new Map<string, Promise<{ token: string; data: CustomMcpAuthData; changed: boolean } | null>>();

type OAuthStatePayload = { actorId: string; connectionId: string; scope: CustomMcpScope; businessId: string; activeBusinessId: string; locale: "es" | "en"; expiresAt: number; returnTo?: string };

function makeState(payload: OAuthStatePayload) {
  const body = Buffer.from(JSON.stringify({ ...payload, n: randomBytes(18).toString("base64url") })).toString("base64url");
  return `${body}.${signData("mcp-custom-oauth-state", body)}`;
}

function readState(value: string): OAuthStatePayload | null {
  const [body, signature, ...rest] = value.split(".");
  if (!body || !signature || rest.length) return null;
  if (!verifyData("mcp-custom-oauth-state", body, signature)) return null;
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

/** Standard OIDC prompt values the authorization server accepts to ask for the account again (Google: select_account). */
function accountPrompt(data: CustomMcpAuthData, authorizationUrl: URL): string | undefined {
  const metadata = (data.discoveryState as { authorizationServerMetadata?: { prompt_values_supported?: unknown } } | undefined)?.authorizationServerMetadata;
  const supported = Array.isArray(metadata?.prompt_values_supported) ? metadata.prompt_values_supported.filter((value): value is string => typeof value === "string") : null;
  if (supported) return ["select_account", "login"].find((value) => supported.includes(value));
  return authorizationUrl.hostname === "accounts.google.com" ? "select_account" : "login";
}

export async function startCustomMcpOAuth(row: CustomMcpRow, initial: CustomMcpAuthData, options: { switchAccount?: boolean } = {}) {
  const actorId = initial.oauthActor ?? row.user;
  const active = await resolveBusinessScope(actorId);
  const activeBusinessId = initial.oauthActiveBusinessId ?? "";
  if (active.businessId !== activeBusinessId || !(await hasActivePlan(row.user))) throw new Error("Custom MCP plan or active business changed.");
  if (row.scope === "account" && actorId !== row.user) throw new Error("Account MCP connections are private to their user.");
  if (row.scope === "business" && (!canManageBusinessMcp(active.role) || (active.ownerUserId ?? actorId) !== row.user || row.business !== active.businessId || initial.oauthBusinessId !== active.businessId)) throw new Error("Only roles that manage integrations can connect a business MCP server.");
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
  // Switching account: ask the provider to show the account chooser / login instead of reusing its current session.
  const prompt = options.switchAccount ? accountPrompt(next, authUrl) : undefined;
  if (prompt) authUrl.searchParams.set("prompt", prompt);
  const latest = await resolveBusinessScope(actorId);
  if (latest.businessId !== activeBusinessId || !(await hasActivePlan(row.user)) || (row.scope === "business" && (!canManageBusinessMcp(latest.role) || (latest.ownerUserId ?? actorId) !== row.user))) throw new Error("Custom MCP plan or active business changed.");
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

export function customMcpOAuthScope(value: string): CustomMcpScope {
  return readState(value)?.scope ?? "account";
}

/**
 * El OAuth de una conexión nueva no se completó (cancelado, con error o abandonado): la conexión no queda registrada.
 * Solo borra filas que nunca tuvieron sesión (marca oauthFirst, sin token); una reautorización o una conexión completa no se toca.
 */
export async function abandonCustomMcpOAuth(actorId: string, stateValue: string) {
  const state = readState(stateValue);
  if (!state || state.actorId !== actorId) return;
  let ownerId = actorId;
  if (state.scope === "business") {
    const current = await resolveBusinessScope(actorId);
    if (current.businessId !== state.businessId) return;
    ownerId = current.ownerUserId ?? actorId;
  }
  const row = await findCustomMcpConnection(ownerId, state.connectionId, state.scope, state.scope === "business" ? state.businessId : undefined);
  if (!row || row.auth_mode !== "oauth") return;
  const data = decryptCustomMcpData(row.auth_data_enc, row.id);
  if (!data.oauthFirst || data.oauthReconnect || data.tokens?.access_token) return;
  if (data.oauthState && data.oauthState !== stateValue) return;
  await deleteCustomMcpConnection(ownerId, row.id, state.scope, state.scope === "business" ? state.businessId : undefined);
}

export async function completeCustomMcpOAuth(input: { actorId: string; state: string; code: string; iss?: string }) {
  const state = readState(input.state);
  if (!state || state.actorId !== input.actorId) return false;
  const current = await resolveBusinessScope(state.actorId);
  if (current.businessId !== state.activeBusinessId) return false;
  let ownerId = state.actorId;
  if (state.scope === "business") {
    if (!state.businessId || current.businessId !== state.businessId) return false;
    if (!canManageBusinessMcp(current.role)) return false;
    ownerId = current.ownerUserId ?? state.actorId;
  }
  if (!(await hasActivePlan(ownerId))) return false;
  if (!await consumeCustomMcpOAuthState(state.actorId, state.connectionId, createHash("sha256").update(input.state).digest("hex"))) return false;
  const row = await findCustomMcpConnection(ownerId, state.connectionId, state.scope, state.scope === "business" ? state.businessId : undefined);
  if (!row || row.auth_mode !== "oauth") return false;
  const data = decryptCustomMcpData(row.auth_data_enc, row.id);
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
  if (latestScope.businessId !== state.activeBusinessId || !(await hasActivePlan(ownerId)) || (state.scope === "business" && (latestScope.ownerUserId !== ownerId || !canManageBusinessMcp(latestScope.role)))) return false;
  if (!(await findCustomMcpConnection(ownerId, row.id, state.scope, state.scope === "business" ? state.businessId : undefined))) return false;
  const accessToken = next.tokens?.access_token;
  if (typeof accessToken !== "string") return false;
  const mcp = await openCustomMcp({ url: row.url, token: accessToken });
  await mcp.close();
  const finalScope = await resolveBusinessScope(state.actorId);
  const finalBusinessAllowed = state.scope !== "business" || finalScope.businessId === state.businessId && canManageBusinessMcp(finalScope.role) && (finalScope.ownerUserId ?? state.actorId) === ownerId;
  if (finalScope.businessId !== state.activeBusinessId || !finalBusinessAllowed || !(await hasActivePlan(ownerId)) || !(await findCustomMcpConnection(ownerId, row.id, state.scope, state.scope === "business" ? state.businessId : undefined))) return false;
  await updateCustomMcpAuthData(row, { ...next, refreshFailure: undefined, disconnected: undefined, oauthFirst: undefined, oauthReconnect: undefined });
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

/** Best effort RFC 7009 revocation at the provider: a failure never blocks closing the session locally. */
async function revokeTokens(data: CustomMcpAuthData) {
  try {
    const endpoint = (data.discoveryState as { authorizationServerMetadata?: { revocation_endpoint?: unknown } } | undefined)?.authorizationServerMetadata?.revocation_endpoint;
    const info = data.clientInformation as { client_id?: unknown; client_secret?: unknown } | undefined;
    const clientId = typeof info?.client_id === "string" ? info.client_id : data.clientId;
    const clientSecret = typeof info?.client_secret === "string" ? info.client_secret : data.clientSecret;
    if (typeof endpoint !== "string" || !clientId) return;
    const url = await validatePublicMcpUrl(endpoint);
    const tokens = [
      ["refresh_token", data.tokens?.refresh_token],
      ["access_token", data.tokens?.access_token],
    ] as const;
    for (const [hint, token] of tokens) {
      if (typeof token !== "string" || !token) continue;
      const body = new URLSearchParams({ token, token_type_hint: hint, client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) });
      const response = await safeMcpFetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(4_000) });
      await response.body?.cancel().catch(() => undefined);
    }
  } catch { /* best effort */ }
}

/**
 * Closes the OAuth session of a connection: revokes and forgets the tokens but keeps the connection (name, URL, logo) and its client registration,
 * so it can sign in again later. Returns false when it does not exist, cannot be managed by the actor, or is not OAuth.
 */
export async function disconnectCustomMcpSession(actorId: string, id: string) {
  const row = await findManageableCustomMcp(actorId, id);
  if (!row || row.auth_mode !== "oauth") return false;
  const data = decryptCustomMcpData(row.auth_data_enc, row.id);
  await revokeTokens(data);
  const kept: CustomMcpAuthData = {
    ...(data.clientId ? { clientId: data.clientId } : {}),
    ...(data.clientSecret ? { clientSecret: data.clientSecret } : {}),
    ...(data.clientInformation ? { clientInformation: data.clientInformation } : {}),
    disconnected: true,
  };
  await updateCustomMcpAuthData(row, kept);
  return true;
}

export type ReconnectCustomMcpResult = { status: number; body: Record<string, unknown> };

/**
 * Starts the OAuth flow again on an existing connection (same row, same client registration), optionally asking the provider to choose another account.
 * The previous session ends when the new authorization starts; if the user never completes it the connection stays "pending" and can be retried.
 */
export async function reconnectCustomMcp(input: { actorId: string; id: string; locale: "es" | "en"; returnTo?: string; switchAccount?: boolean }): Promise<ReconnectCustomMcpResult> {
  const active = await resolveBusinessScope(input.actorId).catch(() => null);
  if (!active) return { status: 503, body: { error: "service_unavailable" } };
  const row = await findManageableCustomMcp(input.actorId, input.id);
  if (!row || isAbandonedCustomMcpPending(row)) return { status: 404, body: { error: "not_found" } };
  if (row.auth_mode !== "oauth") return { status: 400, body: { error: "not_oauth" } };
  if (!(await hasActivePlan(row.user).catch(() => false))) return { status: 403, body: { error: "plan_required" } };
  const previous = decryptCustomMcpData(row.auth_data_enc, row.id);
  const base: CustomMcpAuthData = {
    ...(previous.clientId ? { clientId: previous.clientId } : {}),
    ...(previous.clientSecret ? { clientSecret: previous.clientSecret } : {}),
    oauthReconnect: true,
    oauthActor: input.actorId,
    oauthScope: row.scope,
    oauthBusinessId: row.scope === "business" ? row.business ?? "" : "",
    oauthActiveBusinessId: active.businessId,
    oauthLocale: input.locale,
    ...(input.returnTo ? { oauthReturn: input.returnTo } : {}),
  };
  // First try with the stored client registration; if the provider no longer accepts it, register again.
  const attempts: CustomMcpAuthData[] = previous.clientInformation ? [{ ...base, clientInformation: previous.clientInformation }, base] : [base];
  for (const [index, initial] of attempts.entries()) {
    try {
      const authorizationUrl = await startCustomMcpOAuth(row, initial, { switchAccount: input.switchAccount === true });
      return { status: 200, body: { authorizationUrl } };
    } catch (error) {
      const last = index === attempts.length - 1;
      if (!last) continue;
      console.error("Custom MCP OAuth restart failed", error instanceof Error ? error.name : "unknown");
      return { status: 502, body: { error: error instanceof Error && error.name === "RegistrationRejectedError" ? "registration_rejected" : "oauth_unavailable" } };
    }
  }
  return { status: 502, body: { error: "oauth_unavailable" } };
}
