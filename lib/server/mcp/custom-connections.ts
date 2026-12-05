import { open, seal } from "@/lib/server/secrets";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { CustomMcpUrlError, normalizeCustomMcpUrl } from "@/lib/server/mcp/custom-transport";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { MCP_CONNECTION_LIMIT } from "@/lib/mcp-marketplace";
import { invalidateCustomMcpToolCache } from "@/lib/server/mcp/custom-tool-cache";
import type { BusinessScope } from "@/lib/business-scope";
import { can } from "@/lib/teams";
import { accountFromTokens } from "@/lib/mcp-icon";

/** Consecutive refresh failures after which the connection is reported as expired (the user has to reconnect). */
const REFRESH_FAILURES_EXPIRED = 3;
const COLLECTION = "/api/collections/custom_mcp_connections/records";
const OAUTH_STATES = "/api/collections/custom_mcp_oauth_states/records";
/** Single id check for every custom MCP module (PocketBase ids are 15 alphanumeric characters). */
export const RECORD_ID = /^[a-zA-Z0-9]{15}$/;
const ID_FIELDS = "id,user,business,scope,name,url,auth_mode,auth_data_enc,enabled,created,updated";
/** Only the icon endpoint reads the stored logo (it can be large): lists never select it. */
const ICON_FIELDS = `${ID_FIELDS},icon`;
/** Business connections are managed by roles with the integrations_manage permission (owner and admin). */
export const canManageBusinessMcp = (role: Parameters<typeof can>[0]) => can(role, "integrations_manage");
export const MAX_CUSTOM_MCP_CONNECTIONS = MCP_CONNECTION_LIMIT;

export class CustomMcpLimitError extends Error {
  constructor(message: string) { super(message); this.name = "CustomMcpLimitError"; }
}

export class CustomMcpIconUnsupportedError extends Error {
  constructor(message: string) { super(message); this.name = "CustomMcpIconUnsupportedError"; }
}

export type CustomMcpAuthMode = "none" | "token" | "oauth";
export type CustomMcpScope = "account" | "business";
/** active: lista para usar. pending: OAuth sin completar. expired: token vencido sin refresh (hay que reconectar). disconnected: sesión cerrada a propósito (se conserva la conexión). */
export type CustomMcpHealth = "active" | "pending" | "expired" | "disconnected";
export type CustomMcpConnection = { id: string; name: string; url: string; authMode: CustomMcpAuthMode; scope: CustomMcpScope; canManage: boolean; enabled: boolean; status?: CustomMcpHealth; account?: string; /** Changes when the connection is edited: cache buster for its logo. */ updated?: string };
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
  /** Conexión nueva cuyo OAuth todavía no terminó: si no se completa no queda registrada (se oculta y se borra). */
  oauthFirst?: boolean;
  /** Reautorización de una conexión que ya estuvo completa: si no se completa se conserva y se ofrece reconectar. */
  oauthReconnect?: boolean;
  /** The user closed the session on purpose: tokens are gone, the connection and the client registration stay. */
  disconnected?: boolean;
  /** Failed refreshes: no network attempt until retryAtMs (exponential backoff). Cleared by a successful refresh or a new authorization. */
  refreshFailure?: { count: number; retryAtMs: number };
};
export type CustomMcpRow = {
  id: string; user: string; business?: string; scope: CustomMcpScope; name: string; url: string; auth_mode: CustomMcpAuthMode;
  auth_data_enc?: string; enabled?: boolean | null; created?: string; updated?: string;
  /** Custom logo: https URL or small image data URL. Absent until the icon migration is applied. */
  icon?: string;
};

/** AAD = id of the row that stores the data: a ciphertext copied to another connection does not decrypt (v2; v1 legacy has no AAD). */
export function encryptCustomMcpData(value: CustomMcpAuthData, rowId: string) {
  return seal("mcp-cred-enc", JSON.stringify(value), rowId);
}

export function decryptCustomMcpData(value: string | undefined, rowId: string): CustomMcpAuthData {
  if (!value) return {};
  return JSON.parse(open("mcp-cred-enc", value, rowId)) as CustomMcpAuthData;
}

function publicConnection(row: CustomMcpRow, canManage: boolean): CustomMcpConnection {
  const url = new URL(row.url);
  url.search = "";
  url.hash = "";
  return { id: row.id, name: row.name, url: url.toString(), authMode: row.auth_mode, scope: row.scope, canManage, enabled: row.enabled !== false, ...(row.updated ? { updated: row.updated } : {}) };
}

/** Estado de la credencial y cuenta conectada, sin red: solo mira lo guardado (cifrado) de las conexiones OAuth. */
function connectionInfo(row: CustomMcpRow): { status: CustomMcpHealth; account?: string } {
  if (row.auth_mode !== "oauth") return { status: "active" };
  try {
    const data = decryptCustomMcpData(row.auth_data_enc, row.id);
    if (data.disconnected && !data.oauthState) return { status: "disconnected" };
    if (data.oauthState || typeof data.tokens?.access_token !== "string") return { status: "pending" };
    const expires = data.tokens.expires_at_ms;
    if (typeof expires === "number" && expires <= Date.now() && (!data.tokens.refresh_token || (data.refreshFailure?.count ?? 0) >= REFRESH_FAILURES_EXPIRED)) return { status: "expired" };
    const account = accountFromTokens(data.tokens);
    return { status: "active", ...(account ? { account } : {}) };
  } catch { return { status: "expired" }; }
}

/**
 * OAuth que nunca se completó (usuario canceló, falló o abandonó): no es una conexión. Las filas pendientes sin marca de reautorización
 * (las nuevas y las viejas anteriores a la marca) se ignoran en listados, topes y duplicados, y se borran al reconectar o al fallar el callback.
 */
export function isAbandonedCustomMcpPending(row: CustomMcpRow): boolean {
  if (row.auth_mode !== "oauth") return false;
  try {
    const data = decryptCustomMcpData(row.auth_data_enc, row.id);
    if (data.disconnected && !data.oauthState) return false;
    return (Boolean(data.oauthState) || typeof data.tokens?.access_token !== "string") && !data.oauthReconnect;
  } catch { return false; }
}

const queryRows = async (filter: string, fields = ID_FIELDS) => {
  const params = new URLSearchParams({ filter, perPage: "100", skipTotal: "1", sort: "created", fields });
  return (await pocketBaseFetch<{ items: CustomMcpRow[] }>(`${COLLECTION}?${params}`)).items;
};

export async function findCustomMcpConnection(ownerId: string, id: string, scope: CustomMcpScope, businessId?: string, withIcon = false): Promise<CustomMcpRow | null> {
  if (!RECORD_ID.test(id)) return null;
  const filter = scope === "business" && businessId
    ? `user = ${JSON.stringify(ownerId)} && business = ${JSON.stringify(businessId)} && scope = "business" && id = ${JSON.stringify(id)}`
    : `user = ${JSON.stringify(ownerId)} && scope = "account" && id = ${JSON.stringify(id)}`;
  return (await queryRows(filter, withIcon ? ICON_FIELDS : ID_FIELDS))[0] ?? null;
}

export async function updateCustomMcpAuthData(row: CustomMcpRow, value: CustomMcpAuthData) {
  await pocketBaseFetch(`${COLLECTION}/${row.id}`, { method: "PATCH", body: JSON.stringify({ auth_data_enc: encryptCustomMcpData(value, row.id) }) });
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
  // The ciphertext is bound (AAD) to the record id, which only exists after the insert: with credentials the row is created
  // disabled and empty, then one PATCH seals them with the real id and enables it. A failed PATCH deletes the empty row.
  const created = await pocketBaseFetch<CustomMcpRow>(COLLECTION, {
    method: "POST",
    body: JSON.stringify({
      user: input.userId,
      ...(input.businessId ? { business: input.businessId } : {}),
      scope: input.scope,
      name: input.name.trim(),
      url: normalized,
      auth_mode: input.authMode,
      auth_data_enc: "",
      enabled: !input.authData,
    }),
  });
  let row = created;
  if (input.authData) {
    try {
      row = await pocketBaseFetch<CustomMcpRow>(`${COLLECTION}/${created.id}`, { method: "PATCH", body: JSON.stringify({ auth_data_enc: encryptCustomMcpData(input.authData, created.id), enabled: true }) });
    } catch (error) {
      await pocketBaseFetch(`${COLLECTION}/${created.id}`, { method: "DELETE" }).catch(() => undefined);
      throw error;
    }
  }
  return { row, connection: publicConnection(row, true) };
}

/** Conexiones reales del dueño en el alcance: sin los OAuth que nunca se completaron. */
export async function getOwnedCustomMcpRows(ownerId: string, scope: CustomMcpScope, businessId?: string) {
  return (await getRawOwnedCustomMcpRows(ownerId, scope, businessId)).filter((row) => !isAbandonedCustomMcpPending(row));
}

const getRawOwnedCustomMcpRows = (ownerId: string, scope: CustomMcpScope, businessId?: string) => {
  return scope === "business" && businessId
    ? queryRows(`user = ${JSON.stringify(ownerId)} && business = ${JSON.stringify(businessId)} && scope = "business"`)
    : queryRows(`user = ${JSON.stringify(ownerId)} && scope = "account"`);
};

/** Borra los OAuth sin completar del alcance que ya no pueden terminar (state vencido) y los del mismo servidor (el nuevo intento los reemplaza). */
export async function purgeAbandonedCustomMcp(ownerId: string, scope: CustomMcpScope, businessId: string | undefined, url: string) {
  const target = normalizeCustomMcpUrl(url);
  const stale = (await getRawOwnedCustomMcpRows(ownerId, scope, businessId)).filter((row) => {
    if (!isAbandonedCustomMcpPending(row)) return false;
    const data = decryptCustomMcpData(row.auth_data_enc, row.id);
    return row.url === target || !data.oauthStateExpiresAt || data.oauthStateExpiresAt <= Date.now();
  });
  await Promise.allSettled(stale.map(async (row) => { await pocketBaseFetch(`${COLLECTION}/${row.id}`, { method: "DELETE" }); invalidateCustomMcpToolCache(row.id); }));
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
    const data = decryptCustomMcpData(row.auth_data_enc, row.id);
    const connection = publicConnection(row, row.scope === "account" ? accountPlan : canManageBusinessMcp(active.role) && businessPlan);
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
    ...(businessScope && (businessPlan || canManageBusinessMcp(businessScope.role)) ? businessRows.filter((row) => row.scope === "business" && row.business === currentBusinessId && row.user === businessOwnerId) : []),
  ];
  return {
    connections: rows.map((row) => {
      const info = connectionInfo(row);
      return { ...publicConnection(row, row.scope === "account" ? true : Boolean(businessScope && canManageBusinessMcp(businessScope.role))), ...info };
    }),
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
  const auth = decryptCustomMcpData(row.auth_data_enc, row.id);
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
    if (access.businessId !== businessId || (access.ownerUserId ?? actorId) !== row.user || !canManageBusinessMcp(access.role)) return false;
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
    if (access.businessId !== businessId || (access.ownerUserId ?? ownerId) !== row.user || !canManageBusinessMcp(access.role)) return false;
  }
  await pocketBaseFetch(`${COLLECTION}/${row.id}`, { method: "DELETE" });
  invalidateCustomMcpToolCache(row.id);
  return true;
}

/** Connection the actor may edit: their own account connection, or one of the active business when their role has integrations_manage. */
export async function findManageableCustomMcp(actorId: string, id: string, withIcon = false): Promise<CustomMcpRow | null> {
  if (!RECORD_ID.test(id)) return null;
  const own = await findCustomMcpConnection(actorId, id, "account", undefined, withIcon);
  if (own) return own;
  const active = await resolveBusinessScope(actorId);
  if (!active.businessId || !canManageBusinessMcp(active.role)) return null;
  return findCustomMcpConnection(active.ownerUserId ?? actorId, id, "business", active.businessId, withIcon);
}

/** Connection the actor may see (own account connection or any of the active business, sellers included), with its stored logo. */
export async function findViewableCustomMcp(actorId: string, id: string): Promise<CustomMcpRow | null> {
  if (!RECORD_ID.test(id)) return null;
  const own = await findCustomMcpConnection(actorId, id, "account", undefined, true);
  if (own) return own;
  const active = await resolveBusinessScope(actorId);
  if (!active.businessId) return null;
  return findCustomMcpConnection(active.ownerUserId ?? actorId, id, "business", active.businessId, true);
}

export type CustomMcpPatch = { name?: string; enabled?: boolean; /** null removes the custom logo. */ icon?: string | null };

/** Renames, toggles or changes the logo of one connection. Returns null when it does not exist or the actor cannot manage it. */
export async function updateCustomMcpConnection(actorId: string, id: string, patch: CustomMcpPatch) {
  const row = await findManageableCustomMcp(actorId, id);
  if (!row) return null;
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.enabled !== undefined) body.enabled = patch.enabled;
  if (patch.icon !== undefined) body.icon = patch.icon ?? "";
  if (Object.keys(body).length === 0) return { name: row.name, enabled: row.enabled !== false, updated: row.updated };
  const saved = await pocketBaseFetch<Partial<CustomMcpRow>>(`${COLLECTION}/${row.id}`, { method: "PATCH", body: JSON.stringify(body) });
  // PocketBase silently drops unknown fields (the icon field exists only after its migration): only report what was really stored.
  if (patch.name !== undefined && saved?.name !== patch.name) throw new Error("Custom MCP name was not persisted.");
  if (patch.enabled !== undefined && saved?.enabled !== patch.enabled) throw new Error("Custom MCP enabled flag was not persisted.");
  if (patch.icon !== undefined && (saved?.icon ?? "") !== (patch.icon ?? "")) throw new CustomMcpIconUnsupportedError("Custom MCP icon was not persisted.");
  invalidateCustomMcpToolCache(row.id);
  return { name: saved.name ?? row.name, enabled: saved.enabled !== false, updated: saved.updated ?? row.updated };
}
