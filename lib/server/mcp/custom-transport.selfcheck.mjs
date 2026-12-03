// Run: node --experimental-strip-types lib/server/mcp/custom-transport.selfcheck.mjs
// Safe, local-only checks. No request is made to a public host.
import assert from "node:assert/strict";
import { normalizeCustomMcpUrl, safeMcpFetch } from "./custom-transport.ts";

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

console.log("custom MCP transport selfcheck ok");
