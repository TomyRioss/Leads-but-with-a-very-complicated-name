// Headless self-check of exploreJson's transient retry. Fake fetch, no network, no AI.
// Run: node lib/server/explore/ai.selfcheck.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const stubs = { "server-only": "export {};", "@/lib/server/ai-usage": "export async function recordAiUsage() {}" };
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { url: `stub:${specifier}`, shortCircuit: true };
    const base = specifier.startsWith("@/") ? pathToFileURL(root + specifier.slice(2)).href
      : specifier.startsWith(".") && context.parentURL?.startsWith("file:") ? new URL(specifier, context.parentURL).href : null;
    if (base && !/\.[cm]?[jt]s$/.test(base) && existsSync(fileURLToPath(base + ".ts"))) return next(base + ".ts", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("stub:")) return { format: "module", source: stubs[url.slice(5)], shortCircuit: true };
    return next(url, context);
  },
});

process.env.OPENROUTER_API_KEY = "test";
console.warn = () => {};
const { exploreJson, isTransientAiError } = await import("./ai.ts");

const ok = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const schema = { type: "object", properties: { a: { type: "string" } }, required: ["a"] };
const opts = { name: "t", schema, system: "s", user: "u" };
let queue = [];
let calls = 0;
globalThis.fetch = async () => {
  calls++;
  const next = queue.shift();
  if (next instanceof Error) throw next;
  return next;
};
const run = async (items, extra = {}) => { queue = items; calls = 0; return exploreJson({ ...opts, ...extra }); };
const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

assert.deepEqual(await run([ok('{"a":"x"}')]), { a: "x" });
assert.equal(calls, 1);

// Timeout, 5xx, prose and dropped connection are retried once.
assert.deepEqual(await run([timeout(), ok('{"a":"x"}')]), { a: "x" });
assert.equal(calls, 2);
assert.deepEqual(await run([new Response("bad", { status: 502 }), ok('{"a":"x"}')]), { a: "x" });
assert.deepEqual(await run([ok("no json here"), ok('{"a":"x"}')]), { a: "x" });
assert.deepEqual(await run([new TypeError("fetch failed"), ok('{"a":"x"}')]), { a: "x" });

// Two transient failures in a row: the error surfaces (no endless loop).
await assert.rejects(run([timeout(), timeout(), ok('{"a":"x"}')]), { name: "TimeoutError" });
assert.equal(calls, 2);

// A rejected key/credit is never retried; attempts: 1 disables the retry.
await assert.rejects(run([new Response("{}", { status: 402 }), ok('{"a":"x"}')]), /OpenRouter responded 402/);
assert.equal(calls, 1);
await assert.rejects(run([timeout(), ok('{"a":"x"}')], { attempts: 1 }), { name: "TimeoutError" });
assert.equal(calls, 1);

// Reset of the live text before the retry.
let resets = 0;
await run([timeout(), ok('{"a":"x"}')], { live: undefined });
const live = { text() {}, reset() { resets++; } };
queue = [new Response("x", { status: 503 }), new Response('data: {"choices":[{"delta":{"content":"{\\"a\\":\\"y\\"}"}}]}\n\ndata: [DONE]\n\n', { status: 200 })];
calls = 0;
assert.deepEqual(await exploreJson({ ...opts, live }), { a: "y" });
assert.equal(resets, 1);

assert.equal(isTransientAiError(new Error("OPENROUTER_API_KEY is not configured")), false);
assert.equal(isTransientAiError(new Error("explore AI deadline reached")), false);
console.log("ai.selfcheck ok");
