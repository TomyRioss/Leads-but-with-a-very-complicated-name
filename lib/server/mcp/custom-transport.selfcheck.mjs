// Run: node --experimental-strip-types lib/server/mcp/custom-transport.selfcheck.mjs
// Safe, local-only checks. No request is made to a public host.
import assert from "node:assert/strict";
import { normalizeCustomMcpUrl, safeMcpFetch, sanitizeRemoteTools } from "./custom-transport.ts";

assert.equal(normalizeCustomMcpUrl("https://mcp.example.test/tools///"), "https://mcp.example.test/tools///");
assert.equal(normalizeCustomMcpUrl("https://mcp.example.test"), "https://mcp.example.test/");

for (const input of [
  "http://mcp.example.test/mcp",
  "https://user:secret@mcp.example.test/mcp",
  "https://mcp.example.test/mcp#fragment",
  "https://127.0.0.1/mcp",
  "https://10.1.2.3/mcp",
  "https://169.254.169.254/latest/meta-data",
  "https://[::ffff:7f00:1]/mcp",
  "https://[::1]/mcp",
  "https://[fe80::1]/mcp",
  `https://${"a".repeat(2_050)}.test/mcp`,
]) assert.throws(() => normalizeCustomMcpUrl(input));

await assert.rejects(() => safeMcpFetch("https://127.0.0.1/mcp", { method: "POST", redirect: "error" }), /public IP/);
await assert.rejects(() => safeMcpFetch("http://127.0.0.1/mcp", { redirect: "error" }), /HTTPS/);

// Tool listing: bad tools are dropped one by one, never the whole server; more than 100 tools are truncated.
const schema = { type: "object", properties: {} };
const many = Array.from({ length: 150 }, (_, i) => ({ name: "tool_" + i, inputSchema: schema }));
assert.equal(sanitizeRemoteTools(many).length, 100, "truncated to 100, not rejected");
const mixed = sanitizeRemoteTools([
  { name: "ok", description: "x".repeat(900), inputSchema: schema, annotations: { readOnlyHint: true } },
  { name: "no_schema" },
  { name: "", inputSchema: schema },
  { name: "ok", inputSchema: schema },
  { name: "big", inputSchema: { type: "object", properties: { a: { type: "string", default: "x".repeat(70_000) } } } },
  { name: "array_schema", inputSchema: [] },
  { name: "destructive", inputSchema: schema, annotations: { destructiveHint: true } },
  { name: "plain", inputSchema: schema },
]);
assert.deepEqual(mixed.map((tool) => tool.name), ["ok", "destructive", "plain"], "invalid, duplicate and oversized tools are dropped alone");
assert.equal(mixed[0].description.length, 500, "description capped");
assert.equal(mixed[0].readOnly, true);
assert.equal(mixed[1].readOnly, false);
assert.equal(mixed[2].readOnly, false, "no annotations = not read-only");

console.log("custom MCP transport selfcheck ok");
