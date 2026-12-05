// No network or PocketBase: ownership, plan expiry, and encrypted credentials use in-memory dependencies.
// Run: node --experimental-strip-types lib/server/mcp/custom-connections.selfcheck.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const stub = `
const records = [];
const states = [];
let seq = 1;
globalThis.__customMcpDb = { records, states, plans: new Set(), scopes: new Map(), reads: 0 };
const data = globalThis.__customMcpDb;
function matches(row, filter) {
  for (const field of ["user", "business", "scope", "id", "state_hash", "connection"]) {
    const found = filter.match(new RegExp("(?:^| && )" + field + " = \\\"([^\\\"]*)\\\""));
    if (found && String(row[field] ?? "") !== found[1]) return false;
  }
  return true;
}
export async function pocketBaseFetch(path, init = {}) {
  const [pathname, queryString = ""] = path.split("?");
  const params = new URLSearchParams(queryString);
  const stateTable = pathname.includes("custom_mcp_oauth_states");
  const table = stateTable ? states : records;
  const base = pathname.endsWith("/records");
  const id = base ? "" : pathname.split("/").at(-1);
  if (init.method === "POST") {
    const row = { ...JSON.parse(init.body), id: String(seq++).padStart(15, "0") };
    table.push(row);
    return row;
  }
  if (init.method === "PATCH") {
    const row = table.find((entry) => entry.id === id);
    const body = JSON.parse(init.body);
    if (data.dropEnabled) delete body.enabled;
    if (data.dropIcon) delete body.icon;
    Object.assign(row, body);
    return row;
  }
  if (init.method === "DELETE") {
    const index = table.findIndex((entry) => entry.id === id);
    if (index < 0) throw new Error("not found");
    table.splice(index, 1);
    return null;
  }
  data.reads++;
  let list = table;
  const filter = params.get("filter") ?? "";
  if (filter.includes("expires_at < ")) {
    const before = new Date(filter.match(/expires_at < \\\"([^\\\"]+)/)?.[1] ?? "");
    list = list.filter((row) => new Date(row.expires_at) < before);
  } else if (!filter.startsWith("(")) list = list.filter((row) => matches(row, filter));
  return { items: list.slice(0, Number(params.get("perPage") ?? 100)), totalItems: list.length };
}`;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/server/pocketbase") return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(stub))}, shortCircuit: true };
  if (specifier === "@/lib/server/usage-limits") return { url: "data:text/javascript,export const hasActivePlan = async (id) => globalThis.__customMcpDb.plans.has(id)", shortCircuit: true };
  if (specifier === "@/lib/server/mcp/custom-transport") return { url: "data:text/javascript,export class CustomMcpUrlError extends Error {}; export const normalizeCustomMcpUrl = (url) => new URL(url).toString()", shortCircuit: true };
  if (specifier === "@/lib/server/workspace/active") return { url: "data:text/javascript,export const resolveBusinessScope = async (id) => globalThis.__customMcpDb.scopes.get(id) ?? { userId:id, ownerUserId:id, actorId:id, businessId:'', role:'owner' }", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

process.env.EMAIL_VERIFICATION_SECRET = "custom-mcp-selfcheck-secret";
const connections = await import("./custom-connections.ts");
const toolCache = await import("./custom-tool-cache.ts");
const db = globalThis.__customMcpDb;
const owner = "owner00000000001";
const seller = "seller0000000001";
const business = "business00000001";
db.scopes.set(owner, { userId: owner, ownerUserId: owner, actorId: owner, businessId: business, role: "owner" });
db.scopes.set(seller, { userId: owner, ownerUserId: owner, actorId: seller, businessId: business, role: "seller" });
db.plans.add(owner);

const secret = "bearer-token-that-must-not-leak";
const aadId = "rowid0000000001";
const sealed = connections.encryptCustomMcpData({ token: secret }, aadId);
assert.ok(!sealed.includes(secret));
assert.equal(connections.decryptCustomMcpData(sealed, aadId).token, secret);
assert.throws(() => connections.decryptCustomMcpData(`${sealed.slice(0, -2)}aa`, aadId));

const account = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "Cuenta privada", url: "https://mcp.example/tools/", authMode: "token", authData: { token: secret } });
// v2: with LEADTA_APP_SECRET the stored credentials are sealed with the row id as AAD (legacy rows keep working).
assert.ok(db.records.find((row) => row.id === account.row.id).auth_data_enc.startsWith("v1."), "no app secret: legacy format");
process.env.LEADTA_APP_SECRET = "x".repeat(40);
assert.equal(connections.decryptCustomMcpData(db.records.find((row) => row.id === account.row.id).auth_data_enc, account.row.id).token, secret, "legacy row readable after the new secret is set");
const sealedV2 = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "v2", url: "https://mcp.example/v2/", authMode: "token", authData: { token: secret } });
const storedV2 = db.records.find((row) => row.id === sealedV2.row.id);
assert.ok(storedV2.auth_data_enc.startsWith("v2."), "new rows are sealed as v2");
assert.equal(storedV2.enabled, true, "row is enabled once the credentials are stored");
assert.equal(connections.decryptCustomMcpData(storedV2.auth_data_enc, sealedV2.row.id).token, secret);
assert.throws(() => connections.decryptCustomMcpData(storedV2.auth_data_enc, account.row.id), "ciphertext copied to another row does not open");
await connections.updateCustomMcpAuthData(account.row, { token: secret });
assert.ok(db.records.find((row) => row.id === account.row.id).auth_data_enc.startsWith("v2."), "writing a legacy row re-seals it as v2");
await connections.deleteCustomMcpConnection(owner, sealedV2.row.id, "account");

const shared = await connections.createCustomMcpConnection({ userId: owner, businessId: business, scope: "business", name: "Servidor negocio", url: "https://mcp.example/business/", authMode: "none" });
assert.equal((await connections.listCustomMcpConnectionsForManagement(seller, business)).connections.map((row) => row.id).join(), shared.row.id, "member sees only the active business connection metadata");
assert.equal(await connections.getCustomMcpCredentials(seller, account.row.id, business), null, "member cannot read owner's account connection");
assert.equal((await connections.getCustomMcpCredentials(seller, shared.row.id, business))?.url, shared.row.url, "seller can use active business connection without own plan");
assert.equal((await connections.getCustomMcpCredentials(seller, shared.row.id, business))?.readOnlyOnly, true, "a seller only gets read-only access to business connections");
assert.equal((await connections.getCustomMcpCredentials(owner, shared.row.id, business))?.readOnlyOnly, undefined, "the owner is not restricted");
assert.equal((await connections.getCustomMcpCredentials(owner, account.row.id, business))?.readOnlyOnly, undefined, "account connections are never restricted");
assert.equal((await connections.getCustomMcpCredentials(seller, shared.row.id, business, db.scopes.get(seller)))?.url, shared.row.url, "an already resolved scope is accepted");
// OAuth refresh failures: backoff mark is stored inside the encrypted data; the third failure reads as expired.
const stale = { access_token: "old", refresh_token: "r", expires_at_ms: Date.now() - 1_000 };
const failing = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "OAuth caído", url: "https://mcp.example/oauth/", authMode: "oauth", authData: { tokens: stale, refreshFailure: { count: 1, retryAtMs: Date.now() + 60_000 } } });
const listedOnce = await connections.listCustomMcpConnectionsForManagement(owner);
assert.equal(listedOnce.connections.find((row) => row.id === failing.row.id)?.status, "active", "one failed refresh is still retried");
await connections.updateCustomMcpAuthData(failing.row, { tokens: stale, refreshFailure: { count: 3, retryAtMs: Date.now() + 60_000 } });
const listedThrice = await connections.listCustomMcpConnectionsForManagement(owner);
assert.equal(listedThrice.connections.find((row) => row.id === failing.row.id)?.status, "expired", "repeated refresh failures are reported as expired");
await connections.deleteCustomMcpConnection(owner, failing.row.id, "account");
db.reads = 0;
const discovered = await connections.loadCustomMcpDiscovery(seller, business);
assert.equal(discovered.length, 1, "batch discovery returns the active business connection");
assert.equal(discovered[0].connection.id, shared.row.id);
assert.equal(discovered[0].credentials.readOnlyOnly, true, "discovery marks seller access as read-only");
assert.equal(db.reads, 1, "batch discovery reads rows once per eligible scope, not once per connection");
assert.deepEqual(await connections.loadCustomMcpDiscovery(seller, "otherbusiness0001"), [], "a different active business cannot use these credentials");

db.plans.delete(owner);
assert.equal((await connections.loadCustomMcpDiscovery(seller, business)).length, 0, "business connection is hidden after payer plan expiry");
assert.equal((await connections.listCustomMcpConnectionsForManagement(seller, business)).connections.some((row) => row.id === shared.row.id), false, "members do not see business metadata after payer plan expiry");
assert.equal(await connections.getCustomMcpCredentials(seller, shared.row.id, business), null, "business credential is denied after payer plan expiry");
assert.equal((await connections.listCustomMcpConnectionsForManagement(owner)).connections.some((row) => row.id === account.row.id), true, "owner can still see account metadata to revoke it");
assert.equal(await connections.setCustomMcpConnectionEnabled(owner, account.row.id, "account", undefined, false), true, "owner can disable a connection");
db.dropEnabled = true;
await assert.rejects(() => connections.setCustomMcpConnectionEnabled(owner, account.row.id, "account", undefined, true), /not persisted/, "toggle is not reported ok when the field did not persist");
db.dropEnabled = false;

assert.equal(await connections.deleteCustomMcpConnection(owner, account.row.id, "account"), true, "account connection can be revoked after plan expiry");
assert.equal(await connections.deleteCustomMcpConnection(seller, shared.row.id, "business", business), false, "seller cannot delete a business connection");
toolCache.setCachedCustomMcpTools(shared.row.id, "key", [{ operation: "x" }]);
assert.equal(await connections.deleteCustomMcpConnection(owner, shared.row.id, "business", business), true, "business owner can revoke after plan expiry");
assert.equal(toolCache.getCachedCustomMcpTools(shared.row.id, "key"), undefined, "deleting a connection drops its cached tool listing");

// Manage: rename, logo, enabled, disconnected status and account; business edits need integrations_manage (owner and admin, not seller).
const admin = "admin00000000001";
db.scopes.set(admin, { userId: owner, ownerUserId: owner, actorId: admin, businessId: business, role: "admin" });
db.plans.add(owner);
const managed = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "Loruppa", url: "https://loruppa.example/mcp", authMode: "none" });
const team = await connections.createCustomMcpConnection({ userId: owner, businessId: business, scope: "business", name: "Equipo", url: "https://team.example/mcp", authMode: "none" });
assert.deepEqual(await connections.updateCustomMcpConnection(owner, managed.row.id, { name: "Loruppa CRM" }), { name: "Loruppa CRM", enabled: true, updated: undefined });
assert.equal(db.records.find((row) => row.id === managed.row.id).name, "Loruppa CRM", "rename is stored");
assert.equal((await connections.updateCustomMcpConnection(owner, managed.row.id, { enabled: false })).enabled, false);
const toolKey = "k";
toolCache.setCachedCustomMcpTools(managed.row.id, toolKey, [{ operation: "x" }]);
await connections.updateCustomMcpConnection(owner, managed.row.id, { name: "Loruppa" });
assert.equal(toolCache.getCachedCustomMcpTools(managed.row.id, toolKey), undefined, "editing a connection drops its cached tool listing");
await connections.updateCustomMcpConnection(owner, managed.row.id, { icon: "https://cdn.example/logo.png" });
assert.equal(db.records.find((row) => row.id === managed.row.id).icon, "https://cdn.example/logo.png");
assert.equal((await connections.findViewableCustomMcp(owner, managed.row.id)).id, managed.row.id, "owner can load the connection with its logo");
await connections.updateCustomMcpConnection(owner, managed.row.id, { icon: null });
assert.equal(db.records.find((row) => row.id === managed.row.id).icon, "", "null clears the custom logo");
db.dropIcon = true;
await assert.rejects(() => connections.updateCustomMcpConnection(owner, managed.row.id, { icon: "https://cdn.example/logo.png" }), (error) => error.name === "CustomMcpIconUnsupportedError", "logo is not reported saved when the icon field does not exist yet");
db.dropIcon = false;
assert.equal(await connections.updateCustomMcpConnection(seller, managed.row.id, { name: "Hack" }), null, "another user cannot edit an account connection");
assert.equal(await connections.updateCustomMcpConnection(seller, team.row.id, { name: "Hack" }), null, "seller cannot edit a business connection");
assert.equal((await connections.updateCustomMcpConnection(admin, team.row.id, { name: "Equipo 2" })).name, "Equipo 2", "admin (integrations_manage) can edit a business connection");
assert.equal((await connections.findViewableCustomMcp(seller, team.row.id)).id, team.row.id, "seller can view the business connection logo");
assert.equal(await connections.findViewableCustomMcp(seller, managed.row.id), null, "seller cannot view an account connection of the owner");
assert.equal(await connections.updateCustomMcpConnection(owner, "short", { name: "x" }), null, "invalid id");
const listedAdmin = await connections.listCustomMcpConnectionsForManagement(admin, business);
assert.equal(listedAdmin.connections.find((row) => row.id === team.row.id)?.canManage, true, "admin sees business connections as manageable");
assert.equal((await connections.listCustomMcpConnectionsForManagement(seller, business)).connections.find((row) => row.id === team.row.id)?.canManage, false);
const idToken = `h.${Buffer.from(JSON.stringify({ email: "ana@example.com" })).toString("base64url")}.s`;
const session = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "Sesion", url: "https://session.example/mcp", authMode: "oauth", authData: { tokens: { access_token: "a", refresh_token: "r", id_token: idToken, expires_at_ms: Date.now() + 3_600_000 } } });
const sessionListed = (await connections.listCustomMcpConnectionsForManagement(owner)).connections.find((row) => row.id === session.row.id);
assert.equal(sessionListed.status, "active");
assert.equal(sessionListed.account, "ana@example.com", "the connected account is read from the id_token");
await connections.updateCustomMcpAuthData(session.row, { clientId: "c", disconnected: true });
const closed = (await connections.listCustomMcpConnectionsForManagement(owner)).connections.find((row) => row.id === session.row.id);
assert.equal(closed.status, "disconnected", "a closed session is reported as disconnected, not pending");
assert.equal(closed.account, undefined);
db.scopes.set(owner, { userId: owner, ownerUserId: owner, actorId: owner, businessId: business, role: "owner" });
assert.equal((await connections.loadCustomMcpDiscovery(owner, business)).some((entry) => entry.connection.id === session.row.id), false, "a disconnected connection is not offered to Leadtita");
await connections.updateCustomMcpAuthData(session.row, { clientId: "c", disconnected: true, oauthReconnect: true, oauthState: "pending-state", oauthStateExpiresAt: Date.now() + 1000 });
assert.equal((await connections.listCustomMcpConnectionsForManagement(owner)).connections.find((row) => row.id === session.row.id).status, "pending", "restarting the authorization of a connection that was complete turns it into pending (Reconectar)");
await connections.updateCustomMcpAuthData(session.row, { clientId: "c", disconnected: true, oauthState: "pending-state", oauthStateExpiresAt: Date.now() + 1000 });
assert.equal((await connections.listCustomMcpConnectionsForManagement(owner)).connections.some((row) => row.id === session.row.id), false, "a pending OAuth that never had a session (new or legacy) is not listed");
assert.equal((await connections.getOwnedCustomMcpRows(owner, "account")).some((row) => row.id === session.row.id), false, "nor counted for the limit or duplicates");
const firstTry = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "Nueva", url: "https://first-try.example/mcp", authMode: "oauth", authData: { oauthFirst: true, oauthState: "s1", oauthStateExpiresAt: Date.now() + 600_000 } });
const staleTry = await connections.createCustomMcpConnection({ userId: owner, scope: "account", name: "Vieja", url: "https://stale-try.example/mcp", authMode: "oauth", authData: { oauthFirst: true, oauthState: "s0", oauthStateExpiresAt: Date.now() - 1000 } });
assert.equal((await connections.listCustomMcpConnectionsForManagement(owner)).connections.some((row) => row.id === firstTry.row.id), false, "a new connection whose OAuth is pending is not listed");
await connections.purgeAbandonedCustomMcp(owner, "account", undefined, "https://other.example/mcp");
assert.equal(db.records.some((row) => row.id === staleTry.row.id), false, "an expired pending OAuth is purged");
assert.equal(db.records.some((row) => row.id === firstTry.row.id), true, "an OAuth still in flight in another tab is kept");
await connections.purgeAbandonedCustomMcp(owner, "account", undefined, "https://first-try.example/mcp");
assert.equal(db.records.some((row) => row.id === firstTry.row.id), false, "retrying the same server replaces its abandoned attempt");
assert.equal(db.records.some((row) => row.id === session.row.id), true, "a reauthorization or complete connection is never purged");
for (const id of [managed.row.id, session.row.id]) await connections.deleteCustomMcpConnection(owner, id, "account");
assert.equal(await connections.deleteCustomMcpConnection(owner, team.row.id, "business", business), true, "business connection removed (the route authorizes the admin, then passes the payer id)");

await connections.saveCustomMcpOAuthState(owner, shared.row.id, "expired-state-hash", Date.now() - 1000);
assert.equal(await connections.consumeCustomMcpOAuthState(owner, shared.row.id, "expired-state-hash"), false, "expired OAuth state cannot be consumed");

console.log("custom MCP connection selfcheck ok: manage (rename, logo, status, admin permission), read-only seller, refresh-failure status, cache invalidation, encryption, account/business isolation, plan expiry, revoke permissions, expired OAuth state");
