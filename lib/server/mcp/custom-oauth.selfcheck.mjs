// OAuth metadata and PKCE field contract. No network or database.
// Run: node --experimental-strip-types lib/server/mcp/custom-oauth.selfcheck.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { prepareAuthorizationCodeRequest } from "@modelcontextprotocol/client";

const oauthStub = `export async function auth() { return "REDIRECT"; } export function extractWWWAuthenticateParams() { return {}; }`;
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === "@modelcontextprotocol/client") return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(oauthStub))}, shortCircuit: true };
  if (specifier === "@/lib/server/mcp/custom-connections") return { url: "data:text/javascript,export const consumeCustomMcpOAuthState=async()=>false; export const findCustomMcpConnection=async()=>null; export const saveCustomMcpOAuthState=async()=>{}; export const updateCustomMcpAuthData=async()=>{}", shortCircuit: true };
  if (specifier === "@/lib/server/mcp/custom-transport") return { url: "data:text/javascript,export const normalizeCustomMcpUrl=x=>x; export const safeMcpFetch=fetch; export const validatePublicMcpUrl=async x=>x; export const openCustomMcp=async()=>({close:async()=>{},tools:[]})", shortCircuit: true };
  if (specifier === "@/lib/server/usage-limits") return { url: "data:text/javascript,export const hasActivePlan=async()=>true", shortCircuit: true };
  if (specifier === "@/lib/server/workspace/active") return { url: "data:text/javascript,export const resolveBusinessScope=async()=>({businessId:'',ownerUserId:'u',role:'owner'})", shortCircuit: true };
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(new URL("../../", import.meta.url).href + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

process.env.APP_URL = "https://leadta.app";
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

console.log("custom MCP OAuth selfcheck ok: canonical CIMD, callback URL, PKCE exchange fields");
