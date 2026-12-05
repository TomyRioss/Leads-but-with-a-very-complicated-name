// OAuth metadata and PKCE field contract. No network or database.
// Run: node --experimental-strip-types lib/server/mcp/custom-oauth.selfcheck.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";
import { prepareAuthorizationCodeRequest } from "@modelcontextprotocol/client";

const root = pathToFileURL(new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const oauthStub = `export async function auth() { return "REDIRECT"; } export function extractWWWAuthenticateParams() { return {}; }`;
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === "@modelcontextprotocol/client") return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(oauthStub))}, shortCircuit: true };
  if (specifier === "@/lib/server/mcp/custom-connections") return { url: "data:text/javascript,export const consumeCustomMcpOAuthState=async()=>false; export const findCustomMcpConnection=async()=>globalThis.__oauthRow??null; export const saveCustomMcpOAuthState=async()=>{}; export const updateCustomMcpAuthData=async(row,data)=>{globalThis.__oauthWrites.push(data)}; export const canManageBusinessMcp=(role)=>role==='owner'||role==='admin'; export const decryptCustomMcpData=()=>globalThis.__oauthData??{}; export const findManageableCustomMcp=async()=>globalThis.__oauthRow??null; export const deleteCustomMcpConnection=async(owner,id)=>{globalThis.__oauthDeleted.push(id);return true}; export const isAbandonedCustomMcpPending=()=>false", shortCircuit: true };
  if (specifier === "@/lib/server/mcp/custom-transport") return { url: "data:text/javascript,export const normalizeCustomMcpUrl=x=>x; export const safeMcpFetch=fetch; export const validatePublicMcpUrl=async x=>x; export const openCustomMcp=async()=>({close:async()=>{},tools:[]})", shortCircuit: true };
  if (specifier === "@/lib/server/usage-limits") return { url: "data:text/javascript,export const hasActivePlan=async()=>true", shortCircuit: true };
  if (specifier === "@/lib/server/workspace/active") return { url: "data:text/javascript,export const resolveBusinessScope=async()=>({businessId:'',ownerUserId:'u',role:'owner'})", shortCircuit: true };
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

process.env.APP_URL = "https://leadta.app";
globalThis.__oauthWrites = [];
globalThis.__oauthDeleted = [];
process.env.EMAIL_VERIFICATION_SECRET = "custom-mcp-selfcheck-secret";
const { customMcpClientMetadataDocument, customMcpClientMetadataUrl, customMcpOAuthLocale } = await import("./custom-oauth.ts");
const metadata = customMcpClientMetadataDocument();
assert.equal(metadata.client_id, customMcpClientMetadataUrl(), "CIMD client_id is the exact metadata document URL");
assert.equal(metadata.client_id, "https://leadta.app/api/integrations/custom-mcp/client-metadata");
assert.deepEqual(metadata.redirect_uris, ["https://leadta.app/api/integrations/custom-mcp/callback"]);
assert.equal(metadata.token_endpoint_auth_method, "none");
assert.equal(customMcpOAuthLocale("invalid-state"), "es");

const tokenRequest = prepareAuthorizationCodeRequest("auth-code", "pkce-verifier", "https://leadta.app/api/integrations/custom-mcp/callback");
assert.equal(tokenRequest.get("code"), "auth-code");
assert.equal(tokenRequest.get("code_verifier"), "pkce-verifier");
assert.equal(tokenRequest.get("redirect_uri"), "https://leadta.app/api/integrations/custom-mcp/callback");

// Failed refresh: persists a backoff mark and does not hit the network again until retryAtMs.
const { refreshCustomMcpCredentials } = await import("./custom-oauth.ts");
const row = { id: "r00000000000000", user: "u", scope: "account", url: "https://mcp.example.test/mcp", auth_mode: "oauth", auth_data_enc: "same" };
globalThis.__oauthRow = row;
const expired = { tokens: { access_token: "old", refresh_token: "refresh", expires_at_ms: Date.now() - 1_000 } };
assert.equal(await refreshCustomMcpCredentials(row, expired), null, "refresh that needs a new authorization fails");
assert.equal(globalThis.__oauthWrites.length, 1, "failure mark persisted");
const mark = globalThis.__oauthWrites[0].refreshFailure;
assert.equal(mark.count, 1);
assert.ok(mark.retryAtMs > Date.now() + 30_000 && mark.retryAtMs <= Date.now() + 61_000, "first backoff is about one minute");
assert.equal(globalThis.__oauthWrites[0].tokens.refresh_token, "refresh", "the stored tokens are kept");
assert.equal(await refreshCustomMcpCredentials(row, { ...expired, refreshFailure: mark }), null);
assert.equal(globalThis.__oauthWrites.length, 1, "inside the backoff window nothing is retried or written");
await refreshCustomMcpCredentials(row, { ...expired, refreshFailure: { count: 2, retryAtMs: Date.now() - 1 } });
assert.equal(globalThis.__oauthWrites.length, 2);
assert.equal(globalThis.__oauthWrites[1].refreshFailure.count, 3, "backoff grows with each failure");
globalThis.__oauthRow = { ...row, auth_data_enc: "changed-by-reconnect" };
await refreshCustomMcpCredentials(row, { ...expired, refreshFailure: { count: 3, retryAtMs: Date.now() - 1 } });
assert.equal(globalThis.__oauthWrites.length, 2, "a row changed meanwhile is not overwritten with a stale failure mark");

// Closing the session: tokens are forgotten (and not left in the stored data), the client registration is kept, the row is flagged disconnected.
const { disconnectCustomMcpSession } = await import("./custom-oauth.ts");
globalThis.__oauthRow = row;
globalThis.__oauthData = { clientId: "client-1", clientSecret: "shh", clientInformation: { client_id: "client-1" }, discoveryState: { authorizationServerUrl: "https://as.example" }, tokens: { access_token: "a", refresh_token: "r" }, verifier: "v", oauthState: "s", refreshFailure: { count: 1, retryAtMs: 1 } };
const writesBefore = globalThis.__oauthWrites.length;
assert.equal(await disconnectCustomMcpSession("u", row.id), true);
const closed = globalThis.__oauthWrites[writesBefore];
assert.equal(closed.disconnected, true);
assert.deepEqual([closed.tokens, closed.verifier, closed.oauthState, closed.refreshFailure], [undefined, undefined, undefined, undefined], "tokens and pending state are dropped");
assert.equal(closed.clientId, "client-1");
assert.deepEqual(closed.clientInformation, { client_id: "client-1" }, "the client registration survives to sign in again");
globalThis.__oauthRow = { ...row, auth_mode: "token" };
assert.equal(await disconnectCustomMcpSession("u", row.id), false, "only OAuth connections have a session to close");
globalThis.__oauthRow = null;
assert.equal(await disconnectCustomMcpSession("u", row.id), false, "unknown or unmanageable connection");

// A new connection whose OAuth did not complete is deleted; a reauthorization or a connection that has a session is not.
const { abandonCustomMcpOAuth, customMcpOAuthScope } = await import("./custom-oauth.ts");
const { signData } = await import("@/lib/server/secrets");
const makeState = (extra = {}) => { const body = Buffer.from(JSON.stringify({ actorId: "u", connectionId: row.id, scope: "account", businessId: "", activeBusinessId: "", locale: "es", expiresAt: Date.now() + 60_000, n: "n", ...extra })).toString("base64url"); return `${body}.${signData("mcp-custom-oauth-state", body)}`; };
const state = makeState();
assert.equal(customMcpOAuthScope(state), "account");
assert.equal(customMcpOAuthScope("garbage"), "account");
globalThis.__oauthRow = row;
globalThis.__oauthData = { oauthFirst: true, oauthState: state };
await abandonCustomMcpOAuth("u", state);
assert.deepEqual(globalThis.__oauthDeleted, [row.id], "cancelled first connection is removed");
globalThis.__oauthDeleted.length = 0;
for (const data of [{ oauthReconnect: true, oauthState: state }, { oauthState: state }, { oauthFirst: true, tokens: { access_token: "a" } }, { oauthFirst: true, oauthState: "another-state" }]) {
  globalThis.__oauthData = data;
  await abandonCustomMcpOAuth("u", state);
}
await abandonCustomMcpOAuth("someone-else", state);
await abandonCustomMcpOAuth("u", state + "x");
assert.deepEqual(globalThis.__oauthDeleted, [], "reauthorization, legacy, connected, mismatched state, other actor and tampered state are never deleted");

console.log("custom MCP OAuth selfcheck ok: abandoned first connection removed, session close, canonical CIMD, callback URL, PKCE exchange fields, refresh backoff mark");
