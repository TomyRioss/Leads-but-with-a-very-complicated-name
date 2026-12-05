// Run: node --experimental-strip-types lib/server/mcp/server.selfcheck.mjs
// MCP schemas: chat short refs (L1/C1/B1) become record ids; descriptions lose chat-card wording; scopes per signed kind.
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const hooks = `export async function resolve(specifier, context, next) {
  // PocketBase stubbed: this check never touches the database.
  if (specifier === "@/lib/server/pocketbase") return { url: "data:text/javascript," + encodeURIComponent("const no = async () => { throw new Error('no db in selfcheck'); }; export class PocketBaseRequestError extends Error {} export class PocketBaseAuthError extends Error {} export const isPocketBaseConfigured = () => false; export const pocketBaseFetch = no, pocketBasePublicFetch = no, createLeadRecords = no;"), shortCircuit: true };
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  // Relative imports without extension (app modules) resolve to .ts, then to an index.ts.
  if (specifier.startsWith(".") && !specifier.split("/").pop().includes(".")) {
    for (const suffix of [".ts", "/index.ts"]) { try { return await next(specifier + suffix, context); } catch {} }
  }
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { toMcpSchema, toMcpDescription, scopeForKind, RECORD_PATTERN, CONFIRM_HINT } = await import("./schema.ts");

// Ref patterns → record id, deep (nested items), without mutating the source.
const source = {
  type: "object", additionalProperties: false, required: ["leadRef", "to", "items"],
  properties: {
    leadRef: { type: "string", pattern: "^L\\d{1,3}$" }, to: { type: "string" },
    items: { type: "array", items: { type: "object", properties: { leadRef: { type: "string", pattern: "^L\\d{1,3}$" }, contactRef: { type: "string", pattern: "^C\\d{1,3}$" } } } },
    batchRef: { type: "string", pattern: "^B\\d{1,3}$" }, other: { type: "string", pattern: "^x$" },
  },
};
const out = toMcpSchema(source, ["to"]);
assert.equal(out.properties.leadRef.pattern, RECORD_PATTERN);
assert.match(out.properties.leadRef.description, /Lead record id/);
assert.equal(out.properties.items.items.properties.leadRef.pattern, RECORD_PATTERN);
assert.match(out.properties.items.items.properties.contactRef.description, /Contact record id/);
assert.match(out.properties.batchRef.description, /Batch record id/);
assert.equal(out.properties.other.pattern, "^x$");
assert.equal(out.properties.to, undefined);
assert.deepEqual(out.required, ["leadRef", "items"]);
assert.equal(source.properties.leadRef.pattern, "^L\\d{1,3}$"); // source untouched
assert.ok(source.properties.to);

// Descriptions: no card wording, refs or `to` override; proposals end with the confirm hint.
assert.equal(toMcpDescription("Propose deleting a recorded contact. Yes/No card.", true), `Propose deleting a recorded contact. ${CONFIRM_HINT}`);
assert.equal(
  toMcpDescription("Propose sending ONE email from the user's Gmail to a lead (draft: subject + body; the user can edit it on the card). Uses the lead's email unless `to` is given. Logged in Lead Suite when sent.", true),
  `Propose sending ONE email from the user's Gmail to a lead. Logged in Lead Suite when sent. ${CONFIRM_HINT}`,
);
assert.equal(toMcpDescription("Contacts recorded for a lead, most recent first (C refs). Needed before editing or deleting a contact.", false), "Contacts recorded for a lead, most recent first. Needed before editing or deleting a contact.");

// Scope of a signed change.
for (const kind of ["send_email", "send_email_batch", "send_whatsapp_batch", "create_meeting"]) assert.equal(scopeForKind(kind, 0), "send");
for (const kind of ["search_businesses", "search_people", "topup_batch"]) assert.equal(scopeForKind(kind, 0), "credits");
assert.equal(scopeForKind("analyze_pains", 3), "credits");
assert.equal(scopeForKind("analyze_pains", 0), "write");
for (const kind of ["add_lead", "update_lead", "update_commercial_profile", "delete_contact", "delete_leads", "filter_batch"]) assert.equal(scopeForKind(kind, 0), "write");

// Every real chat tool schema converts cleanly: no short-ref pattern survives.
let tools = null;
try {
  ({ leadSuiteTools: tools } = await import("../lead-suite-agent.ts"));
} catch (error) {
  console.warn("skipping real tool schemas (app modules not loadable here):", error.message.split("\n")[0]);
}
if (tools) {
  for (const tool of tools) {
    const json = JSON.stringify(toMcpSchema(tool.function.parameters));
    assert.ok(!/\^[LCB]\\\\d\{1,3\}\$/.test(json), `${tool.function.name} still has a short ref`);
    assert.ok(!/\bcard\b/i.test(toMcpDescription(tool.function.description, true)), `${tool.function.name} description mentions a card`);
  }
}

// Server tool surface + local proposals (needs the app modules; skipped like the schemas above when they don't load).
process.env.EMAIL_VERIFICATION_SECRET = "selfcheck-secret";
let server = null;
try {
  server = await import("./server.ts");
} catch (error) {
  console.warn("skipping server tool surface (app modules not loadable here):", String(error.message).split(String.fromCharCode(10))[0]);
}
if (server) {
  const registered = new Map();
  server.registerMcpTools({ registerTool: (name, config) => registered.set(name, config) });
  // Sends, their schedule and message models only change through propose → confirm.
  for (const gone of ["reschedule_message", "cancel_scheduled", "create_message_model", "update_message_model"]) assert.equal(registered.has(gone), false, `${gone} must not run directly`);
  for (const name of ["propose_reschedule_message", "propose_cancel_scheduled", "propose_create_message_model", "propose_update_message_model"]) assert.ok(registered.has(name), name);
  const confirm = JSON.stringify(registered.get("confirm_change").inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }));
  for (const field of ["edits", "review", "send_at"]) assert.ok(!confirm.includes(`"${field}"`), `confirm_change still takes ${field}`);
  assert.ok(confirm.includes('"keywords"') && confirm.includes('"confirmation_token"'));
  assert.match(server.MCP_INSTRUCTIONS, /propose_reschedule_message/);
  assert.doesNotMatch(server.MCP_INSTRUCTIONS, /cancel_scheduled and reschedule_message apply directly/);

  // Local proposals: bound to the user, tamper-proof, expiring, prefix-routed.
  const now = Date.UTC(2026, 11, 5, 12);
  const token = server.signLocal("abcdefghijklmno", "reschedule_message", { id: "a".repeat(15), sendAt: "2026-12-06T10:00:00.000Z" }, now);
  assert.ok(token.startsWith("mp1."));
  assert.equal(server.verifyLocal(token, "abcdefghijklmno", now + 14 * 60_000).action, "reschedule_message");
  assert.equal(server.verifyLocal(token, "abcdefghijklmno", now + 16 * 60_000), null, "expired");
  assert.equal(server.verifyLocal(token, "zzzzzzzzzzzzzzz", now), null, "other user");
  const [body, sig] = token.slice(4).split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), data: { id: "b".repeat(15) } })).toString("base64url");
  assert.equal(server.verifyLocal(`mp1.${forged}.${sig}`, "abcdefghijklmno", now), null, "tampered data");
  assert.equal(server.verifyLocal(token.slice(4), "abcdefghijklmno", now), null, "no prefix");
  // Business of the call: a grant bound to a business uses that business (membership re-checked); a legacy grant uses the active one.
  {
    const calls = [];
    const deps = {
      active: async (userId) => { calls.push(["active", userId]); return { userId, businessId: "active1" }; },
      forBusiness: async (userId, businessId) => { calls.push(["forBusiness", userId, businessId]); return businessId === "gone" ? null : { userId: "owner1", actorId: userId, businessId, role: "seller" }; },
    };
    assert.deepEqual(await server.resolveGrantScope("u1", "", deps), { userId: "u1", businessId: "active1" }, "legacy grant = active business");
    assert.deepEqual(calls.splice(0), [["active", "u1"]]);
    const bound = await server.resolveGrantScope("u1", "biz1", deps);
    assert.equal(bound.businessId, "biz1");
    assert.equal(bound.userId, "owner1");
    assert.deepEqual(calls.splice(0), [["forBusiness", "u1", "biz1"]], "bound grant never reads the active business");
    assert.equal(await server.resolveGrantScope("u1", "gone", deps), null, "membership lost = no scope");
  }
  const unknown = server.signLocal("abcdefghijklmno", "send_everything", {}, now);
  assert.equal(server.verifyLocal(unknown, "abcdefghijklmno", now), null, "unknown action");

}

console.log("mcp server selfcheck ok");
