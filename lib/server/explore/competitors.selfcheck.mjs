// Headless self-check of /explorar step 2 (local + international competitors). No network, no PocketBase, no AI.
// Run: node lib/server/explore/competitors.selfcheck.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const realAi = pathToFileURL(root + "lib/server/explore/ai.ts").href;

// Stubs: "server-only" empty, ai-cache in memory, ai-usage no-op, exploreJson fake (the rest of ai.ts is real).
const stubs = {
  "server-only": "export {};",
  "@/lib/server/ai-usage": "export async function recordAiUsage() {}",
  "@/lib/server/ai-cache": `
    const state = globalThis.__aiCache;
    export async function readAiCache(kind, key) { state.reads.push(key); return state.map.get(kind + "|" + key) ?? null; }
    export async function writeAiCache(kind, key, value) { state.writes.push(key); state.map.set(kind + "|" + key, value); }`,
  "@/lib/server/explore/ai": `
    export * from ${JSON.stringify(realAi)};
    export async function exploreJson(opts) { globalThis.__ai.calls.push(opts); return structuredClone(globalThis.__ai.queue.shift() ?? globalThis.__ai.result); }`,
};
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

const cache = { map: new Map(), reads: [], writes: [] };
const ai = { calls: [], result: null, queue: [] };
globalThis.__aiCache = cache;
globalThis.__ai = ai;
const reset = () => { cache.map.clear(); cache.reads.length = 0; cache.writes.length = 0; ai.calls.length = 0; };

const { runCompetitors, competitorsKey, canRegenerate, COMPETITORS_CACHE_VERSION } = await import("./competitors.ts");
const { competitorsCacheKey } = await import("./dedupe.ts");
const { splitCompetitors } = await import("../../explore/types.ts");
const { toBusiness } = await import("../workspace/mapping.ts");

const product = { name: "Loruppa", domain: "loruppa.com", summary: "Páginas para negocios", location: "Argentina", country: "Argentina" };
const modelResult = {
  headline: "No-code small business pages",
  valueProps: ["a", "b", "c"],
  buyerSearches: ["x", "y", "z"],
  differentiators: ["d1", " d1 ", "d2", "d3", "d4", "d5", "d6"],
  competitors: [
    { name: "Wix", domain: "https://www.wix.com/", scope: "international", summary: "Constructor de sitios.", differentiators: [] },
    { name: "Tiendanube", domain: "tiendanube.com", scope: "local", summary: `  Plataforma de tiendas online.  ${"x".repeat(300)}`, differentiators: ["a1", " a1 ", "a2", "a3", "a4", "z".repeat(200)] },
    "linktr.ee", // bare domain → no scope
    { name: "Self", domain: "loruppa.com", scope: "local" }, // own domain → excluded
    { name: "Weird", domain: "weird.io", scope: "global" }, // invalid scope → omitted
    { name: "Empretienda", domain: "empretienda.com", scope: "local" },
    { name: "Squarespace", domain: "squarespace.com", scope: "international" },
    { name: "Wix again", domain: "wix.com", scope: "local" }, // duplicate domain → excluded
    { name: "Mitienda", domain: "mitiendanube.com.ar", scope: "local" },
    { name: "Shopify", domain: "shopify.com", scope: "international" },
    { name: "Webflow", domain: "webflow.com", scope: "international" },
  ],
};
const env = process.env;
const setEnv = (value) => { env.NODE_ENV = value; };

// a) Schema: each competitor requires scope with enum ["local", "international"]; 16 max. Tools: 3 searches, 4 calls.
reset();
setEnv("production");
ai.result = modelResult;
const fresh = await runCompetitors(product, "es");
assert.equal(ai.calls.length, 1);
const opts = ai.calls[0];
const item = opts.schema.properties.competitors.items;
assert.equal(opts.schema.properties.competitors.maxItems, 16);
assert.deepEqual(item.properties.scope, { type: "string", enum: ["local", "international"] });
assert.ok(item.required.includes("scope") && item.required.includes("name") && item.required.includes("domain"));
assert.equal(item.additionalProperties, false);
assert.equal(opts.tools[0].parameters.max_uses, 4);
assert.equal(opts.maxToolCalls, 5);
// web_search only runs without a strict json_schema: research pass first, structuring pass second (regression: model answered from memory, 1 competitor).
assert.equal(opts.research, true);
// The prompt must not carry a literal example domain the model can copy back (it returned only "wix.com").
assert.doesNotMatch(opts.system, /wix\.com/i);
assert.equal(opts.maxTokens, 2500);
// Prompt: at least 10, ideally 10-16, at most 16, even split, never invented.
assert.match(opts.system, /at least 10 and at most 16 companies/);
assert.match(opts.system, /ideally 10-16/);
assert.match(opts.system, /4 to 8 local/);
assert.match(opts.system, /4 to 8 international/);
assert.match(opts.system, /At least 4 competitors must have scope "local"/);
assert.doesNotMatch(opts.system, /add more international/);
assert.match(opts.system, /never invent/);
assert.match(opts.system, /Argentina/);
assert.match(opts.system, /local/i);
assert.match(opts.system, /international/i);
assert.match(opts.system, /global search/i);

// b) Versioned cache key, used for both read and write.
const key = competitorsKey(product, "es");
assert.equal(COMPETITORS_CACHE_VERSION, "v6");
assert.ok(key.startsWith("v6:"));
assert.ok(!key.startsWith("v4:")); // v4 entries (no differentiators) are never served
assert.notEqual(key, competitorsCacheKey(product, "es"));
assert.equal(key, `v6:${competitorsCacheKey(product, "es")}`);
assert.deepEqual(cache.reads, [key]);
assert.deepEqual(cache.writes, [key]);

// c) Normalization: scope kept or omitted, locals first, then internationals, then untagged; own domain and duplicates out; ≤ 16.
assert.deepEqual(fresh.differentiators, ["d1", "d2", "d3", "d4", "d5"]); // dedup + max 5
assert.ok(ai.calls[0].schema.properties.differentiators);
// Per-competitor summary (<= 240) and differentiators (<= 3 of <= 140, deduped); empty values are omitted (legacy shape).
assert.deepEqual(item.properties.summary, { type: "string", maxLength: 240 });
assert.equal(item.properties.differentiators.maxItems, 3);
assert.ok(item.required.includes("summary") && item.required.includes("differentiators"));
assert.match(opts.system, /summary \(1-2 short sentences/);
assert.match(opts.system, /differentiators \(2 to 3 short sentences on how the given product differs from THAT competitor/);
const tiendanube = fresh.competitors.find((competitor) => competitor.domain === "tiendanube.com");
assert.equal(tiendanube.summary.length, 240);
assert.ok(tiendanube.summary.startsWith("Plataforma de tiendas online."));
assert.deepEqual(tiendanube.differentiators, ["a1", "a2", "a3"]);
assert.deepEqual(fresh.competitors.find((competitor) => competitor.domain === "wix.com"), { name: "Wix", domain: "wix.com", scope: "international", summary: "Constructor de sitios." });
assert.ok(!("differentiators" in fresh.competitors.find((competitor) => competitor.domain === "empretienda.com")));
assert.deepEqual(fresh.competitors.map(({ summary, differentiators, ...rest }) => rest), [
  { name: "Tiendanube", domain: "tiendanube.com", scope: "local" },
  { name: "Empretienda", domain: "empretienda.com", scope: "local" },
  { name: "Mitienda", domain: "mitiendanube.com.ar", scope: "local" },
  { name: "Wix", domain: "wix.com", scope: "international" },
  { name: "Squarespace", domain: "squarespace.com", scope: "international" },
  { name: "Shopify", domain: "shopify.com", scope: "international" },
  { name: "Webflow", domain: "webflow.com", scope: "international" },
  { name: "Linktr", domain: "linktr.ee" },
  { name: "Weird", domain: "weird.io" },
]);
assert.ok(!fresh.competitors.some((competitor) => competitor.domain === "loruppa.com"));
assert.ok(!("scope" in fresh.competitors[7]) && !("scope" in fresh.competitors[8]));
assert.equal(ai.calls.length, 1); // 9 ≥ 6: no retry

// 20 from the model → capped at 16 (8 + 8 kept in order).
const many = (scope, count) => Array.from({ length: count }, (_, i) => ({ name: `${scope}${i}`, domain: `${scope}${i}.com`, scope }));
reset();
ai.result = { ...modelResult, competitors: [...many("international", 10), ...many("local", 10)] };
const capped = await runCompetitors(product, "es");
assert.equal(capped.competitors.length, 16);
assert.equal(capped.competitors.filter((competitor) => competitor.scope === "local").length, 10);
assert.equal(ai.calls.length, 1);

// Fewer than 10 but ≥ 6: shown as is, no retry.
reset();
ai.result = { ...modelResult, competitors: many("local", 4).concat(many("international", 3)) };
assert.equal((await runCompetitors(product, "es")).competitors.length, 7);
assert.equal(ai.calls.length, 1);

// Fewer than 6: exactly one retry; the better answer wins, never a loop.
reset();
ai.result = { ...modelResult, competitors: many("local", 3) };
assert.equal((await runCompetitors(product, "es")).competitors.length, 3); // retry also poor → still shown
assert.equal(ai.calls.length, 2);
assert.equal(cache.writes.length, 1);
reset();
ai.queue.push({ ...modelResult, competitors: many("local", 2) });
ai.result = { ...modelResult, competitors: many("local", 6).concat(many("international", 6)) };
assert.equal((await runCompetitors(product, "es")).competitors.length, 12); // retry better → used
assert.equal(ai.calls.length, 2);
// Empty list on the first answer: one retry; a good retry wins. Empty twice: throws after exactly two calls.
reset();
ai.queue.push({ ...modelResult, competitors: [] });
ai.result = modelResult;
assert.ok((await runCompetitors(product, "es")).competitors.length > 0);
assert.equal(ai.calls.length, 2);
reset();
ai.result = { ...modelResult, competitors: [] };
await assert.rejects(runCompetitors(product, "es"), /competitors: empty result/);
assert.equal(ai.calls.length, 2);
assert.equal(cache.writes.length, 0);
ai.result = modelResult;
assert.equal(fresh.headline, "No-code small business pages");

// No local in the first answer: one retry; a retry with locals wins and is cached.
reset();
ai.queue.push({ ...modelResult, competitors: many("international", 10) });
ai.result = { ...modelResult, competitors: many("local", 4).concat(many("international", 6)) };
const fixed = await runCompetitors(product, "es");
assert.equal(ai.calls.length, 2);
assert.equal(fixed.competitors.filter((competitor) => competitor.scope === "local").length, 4);
assert.equal(cache.writes.length, 1);
// Only one local: also retried; retry no better → the first stays.
reset();
ai.queue.push({ ...modelResult, competitors: many("local", 1).concat(many("international", 9)) });
ai.result = { ...modelResult, competitors: many("international", 10) };
assert.equal((await runCompetitors(product, "es")).competitors.filter((competitor) => competitor.scope === "local").length, 1);
assert.equal(ai.calls.length, 2);
// Still no local after the retry: result returned but never cached.
reset();
ai.result = { ...modelResult, competitors: many("international", 10) };
assert.equal((await runCompetitors(product, "es")).competitors.length, 10);
assert.equal(ai.calls.length, 2);
assert.equal(cache.writes.length, 0);
assert.equal(cache.map.size, 0);
ai.result = modelResult;

// Unknown market: the prompt says so and asks to infer it from the domain / language.
reset();
await runCompetitors({ ...product, location: "", country: "" }, "en");
assert.match(ai.calls[0].system, /unknown/i);
assert.match(ai.calls[0].system, /domain/i);
assert.match(ai.calls[0].user, /Market: \(unknown/);

// d0) A cached all-international value is not served.
reset();
cache.map.set(`competitors|${key}`, { headline: "Bad", valueProps: ["a"], buyerSearches: ["b"], competitors: [{ name: "Wix", domain: "wix.com", scope: "international" }] });
assert.equal((await runCompetitors(product, "es")).headline, modelResult.headline);
assert.equal(ai.calls.length, 1);

// d) A cached v2 value is served without the model; a cached value without scope is not.
const cachedValue = {
  headline: "Cached",
  valueProps: ["a"],
  buyerSearches: ["b"],
  competitors: [{ name: "Tiendanube", domain: "tiendanube.com", scope: "local" }, { name: "Wix", domain: "wix.com", scope: "international" }],
};
reset();
cache.map.set(`competitors|${key}`, cachedValue);
const live = [];
assert.deepEqual(await runCompetitors(product, "es", { text: (delta) => live.push(delta), reset() {} }), cachedValue);
assert.equal(ai.calls.length, 0);
assert.equal(live.length, 1);

reset();
cache.map.set(`competitors|${key}`, { ...cachedValue, competitors: [{ name: "Wix", domain: "wix.com" }] });
assert.equal((await runCompetitors(product, "es")).headline, modelResult.headline);
assert.equal(ai.calls.length, 1);
assert.equal(cache.map.get(`competitors|${key}`).headline, modelResult.headline); // overwritten with the v2 shape

// e) regenerate: ignored in production, skips the cache read in development (fresh result still written).
reset();
setEnv("production");
cache.map.set(`competitors|${key}`, cachedValue);
assert.deepEqual(await runCompetitors(product, "es", undefined, { regenerate: true }), cachedValue);
assert.equal(ai.calls.length, 0);

reset();
setEnv("development");
cache.map.set(`competitors|${key}`, cachedValue);
assert.equal((await runCompetitors(product, "es", undefined, { regenerate: true })).headline, modelResult.headline);
assert.equal(ai.calls.length, 1);
assert.equal(cache.reads.length, 0);
assert.deepEqual(cache.writes, [key]);
assert.equal(cache.map.get(`competitors|${key}`).headline, modelResult.headline);

// Development without regenerate still reads the cache.
reset();
cache.map.set(`competitors|${key}`, cachedValue);
assert.deepEqual(await runCompetitors(product, "es"), cachedValue);
assert.equal(ai.calls.length, 0);

setEnv("production");
assert.equal(canRegenerate(true), false);
setEnv("development");
assert.equal(canRegenerate(true), true);
assert.equal(canRegenerate("true"), false);
assert.equal(canRegenerate(1), false);
assert.equal(canRegenerate(undefined), false);
setEnv("production");

// f) Workspace mapping and UI grouping.
const legacy = toBusiness({ id: "x", competitors: [{ name: "C", domain: "c.com" }] });
assert.deepEqual(legacy.competitors, [{ name: "C", domain: "c.com" }]);
assert.ok(!("scope" in legacy.competitors[0]) && !("summary" in legacy.competitors[0]) && !("differentiators" in legacy.competitors[0]));
// Workspace mapping keeps the per-competitor summary and differentiators (bounded) and omits them when empty.
const detailed = toBusiness({ id: "z", competitors: [{ name: "D", domain: "d.com", scope: "local", summary: "Hace X.", differentiators: ["u", "v", "w", "extra", 5] }, { name: "E", domain: "e.com", summary: "", differentiators: [] }] });
assert.deepEqual(detailed.competitors, [{ name: "D", domain: "d.com", scope: "local", summary: "Hace X.", differentiators: ["u", "v", "w"] }, { name: "E", domain: "e.com" }]);
const mixed = toBusiness({
  id: "y",
  competitors: [
    { name: "L", domain: "l.com", scope: "local" },
    { name: "I", domain: "i.com", scope: "international" },
    { name: "G", domain: "g.com", scope: "global" },
    { name: "N", domain: "n.com", scope: null },
  ],
});
assert.deepEqual(mixed.competitors, [
  { name: "L", domain: "l.com", scope: "local" },
  { name: "I", domain: "i.com", scope: "international" },
  { name: "G", domain: "g.com" },
  { name: "N", domain: "n.com" },
]);
assert.ok(!("scope" in mixed.competitors[2]) && !("scope" in mixed.competitors[3]));

const legacySplit = splitCompetitors(legacy.competitors);
assert.equal(legacySplit.scoped, false);
assert.deepEqual(legacySplit.local, legacy.competitors);
assert.deepEqual(legacySplit.international, []);
const mixedSplit = splitCompetitors(mixed.competitors);
assert.equal(mixedSplit.scoped, true);
assert.deepEqual(mixedSplit.local.map((competitor) => competitor.name), ["L", "G", "N"]);
assert.deepEqual(mixedSplit.international.map((competitor) => competitor.name), ["I"]);
assert.deepEqual(splitCompetitors([]), { scoped: false, local: [], international: [] });

console.log("competitors selfcheck ok");
