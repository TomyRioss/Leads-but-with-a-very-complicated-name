import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { CustomMcpUrlError, normalizeCustomMcpUrl } from "@/lib/server/mcp/custom-transport";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { MCP_CONNECTION_LIMIT } from "@/lib/mcp-marketplace";
import { invalidateCustomMcpToolCache } from "@/lib/server/mcp/custom-tool-cache";
import type { BusinessScope } from "@/lib/business-scope";

/** Consecutive refresh failures after which the connection is reported as expired (the user has to reconnect). */
const REFRESH_FAILURES_EXPIRED = 3;
const COLLECTION = "/api/collections/custom_mcp_connections/records";
const OAUTH_STATES = "/api/collections/custom_mcp_oauth_states/records";
/** Single id check for every custom MCP module (PocketBase ids are 15 alphanumeric characters). */
export const RECORD_ID = /^[a-zA-Z0-9]{15}$/;
const ID_FIELDS = "id,user,business,scope,name,url,auth_mode,auth_data_enc,enabled,created";
export const MAX_CUSTOM_MCP_CONNECTIONS = MCP_CONNECTION_LIMIT;

export class CustomMcpLimitError extends Error {
  constructor(message: string) { super(message); this.name = "CustomMcpLimitError"; }
}

export type CustomMcpAuthMode = "none" | "token" | "oauth";
export type CustomMcpScope = "account" | "business";
/** active: lista para usar. pending: OAuth sin completar. expired: token vencido sin refresh (hay que reconectar). */
export type CustomMcpHealth = "active" | "pending" | "expired";
export type CustomMcpConnection = { id: string; name: string; url: string; authMode: CustomMcpAuthMode; scope: CustomMcpScope; canManage: boolean; enabled: boolean; status?: CustomMcpHealth };
export type CustomMcpCredentials = {
  id: string; name: string; url: string; token?: string;
  /** Business connection used by a non-owner member: only tools annotated readOnlyHint may be offered or run. */
  readOnlyOnly?: boolean;
};
export type CustomMcpAuthData = {
  token?: string; clientId?: string; clientSecret?: string; oauthState?: string; oauthStateExpiresAt?: number;
  verifier?: string; discoveryState?: unknown; clientInformation?: Record<string, unknown>; tokens?: Record<string, unknown>;
  oauthActor?: string; oauthScope?: CustomMcpScope; oauthBusinessId?: string; oauthActiveBusinessId?: string;
  oauthLocale?: "es" | "en";
  oauthReturn?: string;
  /** Failed refreshes: no network attempt until retryAtMs (exponential backoff). Cleared by a successful refresh or a new authorization. */
  refreshFailure?: { count: number; retryAtMs: number };
};
export type CustomMcpRow = {
  id: string; user: string; business?: string; scope: CustomMcpScope; name: string; url: string; auth_mode: CustomMcpAuthMode;
  auth_data_enc?: string; enabled?: boolean | null; created?: string;
};

function encryptionKey() {
  const secret = process.env.EMAIL_VERIFICATION_SECRET || process.env.POCKETBASE_SUPERUSER_PASSWORD;
  if (!secret) throw new Error("No server secret configured for custom MCP credentials.");
  return createHmac("sha256", secret).update("leadta:custom-mcp-credentials:v1").digest();
}

export function encryptCustomMcpData(value: CustomMcpAuthData) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
}

export function decryptCustomMcpData(value?: string): CustomMcpAuthData {
  if (!value) return {};
  if (!value.startsWith("v1.")) throw new Error("Unknown custom MCP credential format.");
  const data = Buffer.from(value.slice(3), "base64url");
  if (data.length < 29) throw new Error("Custom MCP credential is truncated.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8")) as CustomMcpAuthData;
}

function publicConnection(row: CustomMcpRow, canManage: boolean): CustomMcpConnection {
  const url = new URL(row.url);
  url.search = "";
  url.hash = "";
  return { id: row.id, name: row.name, url: url.toString(), authMode: row.auth_mode, scope: row.scope, canManage, enabled: row.enabled !== false };
}

/** Estado de la credencial sin red: solo mira lo guardado (cifrado) de las conexiones OAuth. */
function connectionHealth(row: CustomMcpRow): CustomMcpHealth {
  if (row.auth_mode !== "oauth") return "active";
  try {
    const data = decryptCustomMcpData(row.auth_data_enc);
    if (data.oauthState || typeof data.tokens?.access_token !== "string") return "pending";
    const expires = data.tokens.expires_at_ms;
    if (typeof expires === "number" && expires <= Date.now() && (!data.tokens.refresh_token || (data.refreshFailure?.count ?? 0) >= REFRESH_FAILURES_EXPIRED)) return "expired";
    return "active";
  } catch { return "expired"; }
}

const queryRows = async (filter: string) => {
  const params = new URLSearchParams({ filter, perPage: "100", skipTotal: "1", sort: "created", fields: ID_FIELDS });
  return (await pocketBaseFetch<{ items: CustomMcpRow[] }>(`${COLLECTION}?${params}`)).items;
};

export async function findCustomMcpConnection(ownerId: string, id: string, scope: CustomMcpScope, businessId?: string): Promise<CustomMcpRow | null> {
  if (!RECORD_ID.test(id)) return null;
  const filter = scope === "business" && businessId
    ? `user = ${JSON.stringify(ownerId)} && business = ${JSON.stringify(businessId)} && scope = "business" && id = ${JSON.stringify(id)}`
    : `user = ${JSON.stringify(ownerId)} && scope = "account" && id = ${JSON.stringify(id)}`;
  return (await queryRows(filter))[0] ?? null;
}

export async function updateCustomMcpAuthData(row: CustomMcpRow, value: CustomMcpAuthData) {
  await pocketBaseFetch(`${COLLECTION}/${row.id}`, { method: "PATCH", body: JSON.stringify({ auth_data_enc: encryptCustomMcpData(value) }) });
  invalidateCustomMcpToolCache(row.id);
}

export async function saveCustomMcpOAuthState(userId: string, connectionId: string, stateHash: string, expiresAt: number) {
  const oldQuery = new URLSearchParams({ filter: `expires_at < ${JSON.stringify(new Date().toISOString())}`, perPage: "100", skipTotal: "1", fields: "id" });
  const expired = await pocketBaseFetch<{ items: { id: string }[] }>(`${OAUTH_STATES}?${oldQuery}`);
  await Promise.allSettled(expired.items.map((item) => pocketBaseFetch(`${OAUTH_STATES}/${item.id}`, { method: "DELETE" })));
  await pocketBaseFetch(OAUTH_STATES, { method: "POST", body: JSON.stringify({ user: userId, connection: connectionId, state_hash: stateHash, expires_at: new Date(expiresAt).toISOString() }) });
}

export async function consumeCustomMcpOAuthState(userId: string, connectionId: string, stateHash: string) {
  const query = new URLSearchParams({ filter: `user = ${JSON.stringify(userId)} && connection = ${JSON.stringify(connectionId)} && state_hash = ${JSON.stringify(stateHash)}`, perPage: "1", skipTotal: "1", fields: "id,expires_at" });
  const row = (await pocketBaseFetch<{ items: { id: string; expires_at: string }[] }>(`${OAUTH_STATES}?${query}`)).items[0];
  if (!row || Date.parse(row.expires_at.replace(" ", "T")) <= Date.now()) return false;
  try {
    await pocketBaseFetch(`${OAUTH_STATES}/${row.id}`, { method: "DELETE" });
    return true;
  } catch {
    // PocketBase deletion is the single-use claim: a concurrent or replayed callback gets 404.
    return false;
  }
}

export async function createCustomMcpConnection(input: {
  userId: string; businessId?: string; scope: CustomMcpScope; name: string; url: string; authMode: CustomMcpAuthMode; authData?: CustomMcpAuthData;
}) {
  if (!(await hasActivePlan(input.userId))) throw new Error("An active plan is required for custom MCP connections.");
  if ((input.scope === "business") !== Boolean(input.businessId)) throw new Error("Invalid custom MCP scope.");
  const normalized = normalizeCustomMcpUrl(input.url);
  const url = new URL(normalized);
  if (url.search || url.hash) throw new CustomMcpUrlError("MCP server URLs cannot include query parameters or fragments.");
  if ((await getOwnedCustomMcpRows(input.userId, input.scope, input.businessId)).length >= MAX_CUSTOM_MCP_CONNECTIONS) throw new CustomMcpLimitError("Connection limit reached.");
  const row = await pocketBaseFetch<CustomMcpRow>(COLLECTION, {
    method: "POST",
    body: JSON.stringify({
      user: input.userId,
      ...(input.businessId ? { business: input.businessId } : {}),
      scope: input.scope,
      name: input.name.trim(),
      url: normalized,
      auth_mode: input.authMode,
      auth_data_enc: input.authData ? encryptCustomMcpData(input.authData) : "",
      enabled: true,
    }),
  });
  return { row, connection: publicConnection(row, true) };
}

export async function getOwnedCustomMcpRows(ownerId: string, scope: CustomMcpScope, businessId?: string) {
  return scope === "business" && businessId
    ? queryRows(`user = ${JSON.stringify(ownerId)} && business = ${JSON.stringify(businessId)} && scope = "business"`)
    : queryRows(`user = ${JSON.stringify(ownerId)} && scope = "account"`);
}

/** Sellers use what the business owner connected, but only read-only tools (MCP annotations.readOnlyHint). */
const isReadOnlyOnlyRole = (role: string | undefined, scope: CustomMcpScope) => scope === "business" && role === "seller";

/** One batch discovery for Leadtita. Plan checks and row queries are per scope, never per connection. */
export async function loadCustomMcpDiscovery(userId: string, businessId: string): Promise<Array<{ connection: CustomMcpConnection; credentials: CustomMcpCredentials }>> {
  const active = await resolveBusinessScope(userId);
  if (active.businessId !== businessId) return [];
  const ownerId = active.ownerUserId ?? userId;
  // One plan lookup per payer: the business owner is the account user in the common case.
  const accountPlanPromise = hasActivePlan(userId);
  const businessPlanPromise = businessId ? (ownerId === userId ? accountPlanPromise : hasActivePlan(ownerId)) : Promise.resolve(false);
  const [accountPlan, businessPlan] = await Promise.all([accountPlanPromise, businessPlanPromise]);
  const [accountRows, businessRows] = await Promise.all([
    accountPlan ? getOwnedCustomMcpRows(userId, "account") : Promise.resolve([]),
    businessId && businessPlan ? getOwnedCustomMcpRows(ownerId, "business", businessId) : Promise.resolve([]),
  ]);
  const rows = [
    ...(accountPlan ? accountRows.filter((row) => row.scope === "account" && row.user === userId && row.enabled !== false).slice(0, MAX_CUSTOM_MCP_CONNECTIONS) : []),
    ...(businessId && businessPlan ? businessRows.filter((row) => row.scope === "business" && row.user === ownerId && row.business === businessId && row.enabled !== false).slice(0, MAX_CUSTOM_MCP_CONNECTIONS) : []),
  ];
  type Entry = { row: CustomMcpRow; data: CustomMcpAuthData; connection: CustomMcpConnection; credentials: CustomMcpCredentials; changed: boolean };
  const entries = rows.flatMap((row): Entry[] => {
    const data = decryptCustomMcpData(row.auth_data_enc);
    const connection = publicConnection(row, row.scope === "account" ? accountPlan : active.role === "owner" && businessPlan);
    const base = { id: row.id, name: row.name, url: row.url, ...(isReadOnlyOnlyRole(active.role, row.scope) ? { readOnlyOnly: true } : {}) };
    if (row.auth_mode === "oauth") {
      if (data.oauthState || !data.tokens?.access_token) return [];
      const expires = data.tokens.expires_at_ms;
      if (typeof expires === "number" && expires <= Date.now() + 60_000) return [{ row, data, connection, credentials: base, changed: true }];
      return [{ row, data, connection, credentials: { ...base, token: String(data.tokens.access_token) }, changed: false }];
    }
    return [{ row, data, connection, credentials: { ...base, ...(row.auth_mode === "token" && data.token ? { token: data.token } : {}) }, changed: false }];
  });
  const oauthEntries = entries.filter((entry) => entry.row.auth_mode === "oauth" && entry.changed);
  if (oauthEntries.length) {
    const { refreshCustomMcpCredentials } = await import("@/lib/server/mcp/custom-oauth");
    const results = await Promise.all(oauthEntries.map(async (entry) => ({ entry, result: await refreshCustomMcpCredentials(entry.row, entry.data) })));
    for (const { entry, result } of results) {
      if (!result?.token) continue;
      entry.data = result.data;
      entry.credentials.token = result.token;
      entry.changed = result.changed;
    }
    // Remote refreshes take time: revalidate membership, payer plans and connection ownership once before persisting tokens.
    const latest = await resolveBusinessScope(userId);
    const latestOwnerId = latest.ownerUserId ?? userId;
    const latestAccountPlanPromise = hasActivePlan(userId);
    const [latestAccountPlan, latestBusinessPlan, latestAccountRows, latestBusinessRows] = await Promise.all([
      latestAccountPlanPromise,
      businessId ? (ownerId === userId ? latestAccountPlanPromise : hasActivePlan(ownerId)) : Promise.resolve(false),
      getOwnedCustomMcpRows(userId, "account"),
      businessId ? getOwnedCustomMcpRows(ownerId, "business", businessId) : Promise.resolve([]),
    ]);
    const businessStillValid = latest.businessId === businessId && latestOwnerId === ownerId && latestBusinessPlan;
    const latestIds = new Set([
      ...(latestAccountRows.filter((row) => row.scope === "account" && row.user === userId).map((row) => row.id)),
      ...(businessStillValid ? latestBusinessRows.filter((row) => row.scope === "business" && row.user === ownerId && row.business === businessId).map((row) => row.id) : []),
    ]);
    for (const entry of oauthEntries) {
      const allowed = entry.row.scope === "account" ? latestAccountPlan : businessStillValid;
      if (!entry.changed || !allowed || !latestIds.has(entry.row.id) || !entry.credentials.token) continue;
      await updateCustomMcpAuthData(entry.row, entry.data);
    }
    for (const entry of entries) {
      if (entry.row.scope === "account" && !latestAccountPlan) entry.credentials.token = undefined;
      if (entry.row.scope === "business" && (!businessStillValid || !latestIds.has(entry.row.id))) entry.credentials.token = undefined;
    }
  }
  return entries.flatMap((entry) => {
    const allowed = entry.row.scope === "account" ? accountPlan : businessPlan;
    return allowed && (entry.row.auth_mode !== "oauth" || entry.credentials.token) ? [{ connection: entry.connection, credentials: entry.credentials }] : [];
  });
}

/** Settings view can list non-secret metadata for revocation after plan expiry. */
export async function listCustomMcpConnectionsForManagement(actorId: string, businessId?: string) {
  const active = await resolveBusinessScope(actorId);
  const currentBusinessId = businessId ?? active.businessId;
  const businessScope = currentBusinessId && active.businessId === currentBusinessId ? active : null;
  const businessOwnerId = businessScope?.ownerUserId ?? actorId;
  const accountPlanPromise = hasActivePlan(actorId);
  const businessPlanPromise = businessScope ? (businessOwnerId === actorId ? accountPlanPromise : hasActivePlan(businessOwnerId)) : Promise.resolve(false);
  const [accountRows, businessRows, accountPlan, businessPlan] = await Promise.all([
    getOwnedCustomMcpRows(actorId, "account"),
    businessScope ? getOwnedCustomMcpRows(businessOwnerId, "business", currentBusinessId) : Promise.resolve([]),
    accountPlanPromise,
    businessPlanPromise,
  ]);
  const rows = [
    ...accountRows.filter((row) => row.scope === "account" && row.user === actorId),
    ...(businessScope && (businessPlan || businessScope.role === "owner") ? businessRows.filter((row) => row.scope === "business" && row.business === currentBusinessId && row.user === businessOwnerId) : []),
  ];
  return {
    connections: rows.map((row) => ({ ...publicConnection(row, row.scope === "account" ? true : Boolean(businessScope && businessScope.role === "owner")), status: connectionHealth(row) })),
    accountHasActivePlan: accountPlan,
    businessHasActivePlan: businessPlan,
    businessScope,
  };
}

/**
 * Current credentials of one connection, or null when plan, scope, membership or the enabled flag no longer allow using it.
 * `resolved` reuses a scope the caller already resolved for this request (one less PocketBase read).
 */
export async function getCustomMcpCredentials(userId: string, id: string, businessId?: string, resolved?: BusinessScope): Promise<CustomMcpCredentials | null> {
  const active = resolved ?? await resolveBusinessScope(userId);
  const currentBusinessId = businessId ?? active.businessId;
  const businessScope = currentBusinessId && active.businessId === currentBusinessId ? active : null;
  const businessOwnerId = businessScope?.ownerUserId ?? userId;
  const accountPlanPromise = hasActivePlan(userId);
  const businessPlanPromise = businessScope ? (businessOwnerId === userId ? accountPlanPromise : hasActivePlan(businessOwnerId)) : Promise.resolve(false);
  const [accountPlan, businessPlan, accountRow, businessRow] = await Promise.all([
    accountPlanPromise,
    businessPlanPromise,
    findCustomMcpConnection(userId, id, "account"),
    businessScope ? findCustomMcpConnection(businessOwnerId, id, "business", currentBusinessId) : Promise.resolve(null),
  ]);
  const row = accountRow ?? businessRow;
  if (!row) return null;
  if (row.enabled === false) return null;
  if (row.scope === "account" && !accountPlan) return null;
  if (row.scope === "business" && (!businessScope || !businessPlan || businessScope.businessId !== currentBusinessId || businessOwnerId !== row.user)) return null;
  const base = { id: row.id, name: row.name, url: row.url, ...(isReadOnlyOnlyRole(businessScope?.role, row.scope) ? { readOnlyOnly: true } : {}) };
  const auth = decryptCustomMcpData(row.auth_data_enc);
  if (row.auth_mode === "token") return auth.token ? { ...base, token: auth.token } : null;
  if (row.auth_mode === "oauth") {
    const { refreshCustomMcpCredentials } = await import("@/lib/server/mcp/custom-oauth");
    const refreshed = await refreshCustomMcpCredentials(row, auth);
    if (!refreshed?.token) return null;
    if (refreshed.changed) {
      // The refresh took time: one revalidation of scope, payer plan and ownership before persisting the new tokens.
      if (row.scope === "account") {
        if (!(await hasActivePlan(userId)) || !(await findCustomMcpConnection(userId, row.id, "account"))) return null;
      } else {
        const latestActive = await resolveBusinessScope(userId);
        if (latestActive.businessId !== currentBusinessId || (latestActive.ownerUserId ?? userId) !== row.user || !(await hasActivePlan(row.user)) || !(await findCustomMcpConnection(row.user, row.id, "business", currentBusinessId))) return null;
      }
      await updateCustomMcpAuthData(row, refreshed.data);
    }
    return { ...base, token: refreshed.token };
  }
  return base;
}

export async function setCustomMcpConnectionEnabled(actorId: string, id: string, scope: CustomMcpScope, businessId: string | undefined, enabled: boolean) {
  const row = await findCustomMcpConnection(scope === "account" ? actorId : (await resolveBusinessScope(actorId)).ownerUserId ?? actorId, id, scope, businessId);
  if (!row) return false;
  if (scope === "business") {
    if (!businessId) return false;
    const access = await resolveBusinessScope(actorId);
    if (access.businessId !== businessId || (access.ownerUserId ?? actorId) !== row.user || access.role !== "owner") return false;
  }
  // PocketBase silently drops unknown fields: only report success when the stored value is the requested one.
  const saved = await pocketBaseFetch<{ enabled?: unknown }>(`${COLLECTION}/${row.id}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
  if (saved?.enabled !== enabled) throw new Error("Custom MCP enabled flag was not persisted.");
  invalidateCustomMcpToolCache(row.id);
  return true;
}

export async function deleteCustomMcpConnection(ownerId: string, id: string, scope: CustomMcpScope, businessId?: string) {
  if (!RECORD_ID.test(id)) return false;
  const row = await findCustomMcpConnection(ownerId, id, scope, businessId);
  if (!row) return false;
  if (scope === "account") {
    // Revoking an account connection stays available after plan expiry.
  } else {
    if (!businessId) return false;
    const access = await resolveBusinessScope(ownerId);
    if (access.businessId !== businessId || (access.ownerUserId ?? ownerId) !== row.user || access.role !== "owner") return false;
  }
  await pocketBaseFetch(`${COLLECTION}/${row.id}`, { method: "DELETE" });
  invalidateCustomMcpToolCache(row.id);
  return true;
}
