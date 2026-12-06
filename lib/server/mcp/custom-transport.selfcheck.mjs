// Run: node --experimental-strip-types lib/server/mcp/custom-transport.selfcheck.mjs
// Safe, local-only checks. No request is made to a public host.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { boundedIncomingStream, CustomMcpResponseTooLargeError, MAX_RESPONSE_BYTES, normalizeCustomMcpUrl, safeMcpFetch, sanitizeRemoteTools, TOOL_CALL_TOTAL_TIMEOUT_MS } from "./custom-transport.ts";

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

// Response cap: 16 MiB, streamed. A 10 MiB JSON-RPC response parses; 20 MiB is rejected with a stable code.
assert.equal(MAX_RESPONSE_BYTES, 16 * 1024 * 1024);
const rpcOfSize = (bytes) => Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "x".repeat(bytes) }] } }));
const chunked = (buffer) => Readable.from((function* () { for (let i = 0; i < buffer.length; i += 65_536) yield buffer.subarray(i, i + 65_536); })());
const ok = rpcOfSize(10 * 1024 * 1024);
const parsed = await new Response(boundedIncomingStream(chunked(ok))).json();
assert.equal(parsed.result.content[0].text.length, 10 * 1024 * 1024, "10 MiB response parses");
let reported;
const big = rpcOfSize(20 * 1024 * 1024);
await assert.rejects(
  () => new Response(boundedIncomingStream(chunked(big), { onOversize: (error) => { reported = error; } })).json(),
  (error) => error instanceof CustomMcpResponseTooLargeError && error.code === "response_too_large",
  "20 MiB response is rejected with code response_too_large",
);
assert.ok(reported instanceof CustomMcpResponseTooLargeError, "onOversize fires (covers SSE, where the SDK swallows stream errors)");
// Backpressure: a slow consumer does not make the source push everything into memory.
let produced = 0;
const source = new Readable({ read() { produced += 65_536; this.push(produced > 8 * 1024 * 1024 ? null : Buffer.alloc(65_536)); } });
const slow = boundedIncomingStream(source).getReader();
await slow.read();
await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(produced < 1024 * 1024, "source paused while the consumer is not reading (produced " + produced + ")");
await slow.cancel();

// A tools/call gets 180 s (16 MiB from a slow server); the confirm route must allow it.
assert.equal(TOOL_CALL_TOTAL_TIMEOUT_MS, 180_000);
const routeSource = (await import("node:fs")).readFileSync(new URL("../../../app/api/lead-suite/chat/custom-mcp/confirm/route.ts", import.meta.url), "utf8");
assert.ok(Number(/export const maxDuration = (\d+)/.exec(routeSource)?.[1]) * 1000 > TOOL_CALL_TOTAL_TIMEOUT_MS, "confirm route maxDuration covers the tool-call timeout");

console.log("custom MCP transport selfcheck ok");
