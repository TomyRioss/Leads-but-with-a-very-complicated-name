// Headless self-check of the business analysis use case (cache fallback, dedupe, rate limits). No network, no PocketBase, no AI.
// Run: node lib/server/workspace/business-analysis.selfcheck.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const stubs = {
  "server-only": "export {};",
  "@/lib/server/ai-cache": `
    const w = globalThis.__w;
    export async function readAiCache(kind, key) { w.cacheReads.push([kind, key]); return w.cache.has(kind + "|" + key) ? structuredClone(w.cache.get(kind + "|" + key)) : null; }
    export async function writeAiCache(kind, key, value, ttl) { w.cacheWrites.push([kind, key, ttl]); w.cache.set(kind + "|" + key, structuredClone(value)); }`,
  "@/lib/server/workspace/repository": `
    const w = globalThis.__w;
    export async function getBusiness(userId, id) { const b = w.businesses.get(id); return b && b.user === userId ? { id, name: "Biz", domain: "biz.com", summary: "s", headline: "h", valueProps: [], location: "AR", country: "AR", competitors: [], created: "" } : null; }
    export async function getBusinessAnalysis(userId, id) { const b = w.businesses.get(id); return b && b.user === userId ? { found: true, analysis: b.analysis ?? null } : { found: false, analysis: null }; }
    export async function listCampaigns() { return []; }
    export async function saveBusinessAnalysis(id, analysis) { w.saves.push(id); if (w.saveError) throw new Error("pb down"); if (!w.persist) return false; w.businesses.get(id).analysis = structuredClone(analysis); return true; }`,
  "@/lib/server/explore/ai": `
    const w = globalThis.__w;
    export const UNTRUSTED_RULE = "x"; export const languageRule = () => "x"; export const objectSchema = (p) => p;
    export async function exploreJson() {
      w.aiCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (w.aiError) throw new Error("ai down");
      return { differentials: [{ title: "D", detail: "d" }], strengths: [{ title: "S", detail: "s" }] };
    }`,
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

const w = { businesses: new Map(), cache: new Map(), cacheReads: [], cacheWrites: [], saves: [], persist: false, saveError: false, aiCalls: 0, aiError: false };
globalThis.__w = w;
const reset = () => { w.cache.clear(); w.cacheReads.length = 0; w.cacheWrites.length = 0; w.saves.length = 0; w.persist = false; w.saveError = false; w.aiCalls = 0; w.aiError = false; };
const id = (n) => "b" + String(n).padStart(14, "0");
const add = (n, user) => { w.businesses.set(id(n), { user, analysis: null }); return id(n); };
const originalError = console.error;
console.error = () => {};

const { generateAnalysis, readAnalysis, ANALYSIS_CACHE_VERSION } = await import("./business-analysis.ts");

// 1) Foreign / unknown business: 404 on read and generate, no AI.
reset();
const foreign = add(1, "userB");
assert.deepEqual(await readAnalysis("userA", foreign), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await generateAnalysis("userA", foreign, "es", false), { ok: false, status: 404, code: "not_found" });
assert.equal(w.aiCalls, 0);

// 2) Migration NOT applied (save does not persist): the first auto generation writes ai_cache; the next read/generate hit the cache, no AI.
reset();
const unsaved = add(2, "userA");
assert.deepEqual(await readAnalysis("userA", unsaved), { ok: true, value: { analysis: null } });
const first = await generateAnalysis("userA", unsaved, "es", false);
assert.equal(first.ok && first.value.generated, true);
assert.equal(w.aiCalls, 1);
assert.equal(w.cacheWrites.length, 1);
assert.equal(w.cacheWrites[0][0], "analysis");
assert.equal(w.cacheWrites[0][1], `${ANALYSIS_CACHE_VERSION}:userA:${unsaved}`);
const read = await readAnalysis("userA", unsaved);
assert.equal(read.ok && read.value.analysis?.differentials[0].title, "D");
const again = await generateAnalysis("userA", unsaved, "es", false);
assert.equal(again.ok && again.value.generated, false);
assert.equal(w.aiCalls, 1, "cached analysis must not call the AI again");
// Cache is per user + business.
assert.equal(w.cache.has(`analysis|${ANALYSIS_CACHE_VERSION}:userB:${unsaved}`), false);

// 3) Migration applied (save persists): no ai_cache write, saved value wins.
reset();
w.persist = true;
const saved = add(3, "userA");
const generated = await generateAnalysis("userA", saved, "es", false);
assert.equal(generated.ok && generated.value.generated, true);
assert.equal(w.cacheWrites.length, 0);
assert.equal(w.businesses.get(saved).analysis.strengths[0].title, "S");
assert.equal((await generateAnalysis("userA", saved, "es", false)).value.generated, false);
assert.equal(w.aiCalls, 1);

// 4) Save throws: treated as not persisted, cache fallback.
reset();
w.saveError = true;
const failing = add(4, "userA");
assert.equal((await generateAnalysis("userA", failing, "es", false)).ok, true);
assert.equal(w.cacheWrites.length, 1);

// 5) Concurrent requests (strict mode, two tabs) share ONE AI call.
reset();
const busy = add(5, "userA");
const results = await Promise.all([generateAnalysis("userA", busy, "es", false), generateAnalysis("userA", busy, "es", false), generateAnalysis("userA", busy, "es", false)]);
assert.equal(w.aiCalls, 1);
assert.ok(results.every((item) => item.ok));
assert.equal(w.cacheWrites.length, 1);

// 6) AI failure: 502, nothing cached, the next try may call the AI again.
reset();
w.aiError = true;
const broken = add(6, "userA");
assert.deepEqual(await generateAnalysis("userA", broken, "es", false), { ok: false, status: 502, code: "generate_failed" });
assert.equal(w.cacheWrites.length, 0);
w.aiError = false;
assert.equal((await generateAnalysis("userA", broken, "es", false)).ok, true);

// 7) Regenerate always calls the AI; its limit is 10/hour and does not block automatic loads.
reset();
const regen = add(7, "userR");
assert.equal((await generateAnalysis("userR", regen, "es", false)).ok, true);
for (let i = 0; i < 10; i += 1) assert.equal((await generateAnalysis("userR", regen, "es", true)).ok, true, `regenerate ${i + 1}`);
assert.deepEqual(await generateAnalysis("userR", regen, "es", true), { ok: false, status: 429, code: "rate_limited" });
assert.equal(w.aiCalls, 11);
const other = add(8, "userR");
assert.equal((await generateAnalysis("userR", other, "es", false)).ok, true);

// 8) Automatic loads: 60/hour per user; saved or cached ones are served without counting.
reset();
w.persist = true;
for (let n = 100; n < 160; n += 1) assert.equal((await generateAnalysis("userM", add(n, "userM"), "es", false)).ok, true, `auto ${n}`);
assert.deepEqual(await generateAnalysis("userM", add(160, "userM"), "es", false), { ok: false, status: 429, code: "rate_limited" });
assert.equal((await generateAnalysis("userM", id(100), "es", false)).value.generated, false, "saved analysis is served even over the limit");

// 9) Versioning: a cached analysis from the old prompt (no version, or under the old "v1:" key) counts as missing and is regenerated.
reset();
const old = add(9, "userA");
const oldBody = { differentials: [{ title: "Viejo", detail: "d" }], strengths: [{ title: "Viejo", detail: "d" }], generatedAt: "2026-12-02T10:00:00.000Z" };
w.cache.set(`analysis|v1:userA:${old}`, oldBody); // old key: never read
w.cache.set(`analysis|${ANALYSIS_CACHE_VERSION}:userA:${old}`, oldBody); // current key, but no `version` in the body
assert.equal(ANALYSIS_CACHE_VERSION.startsWith("v") && ANALYSIS_CACHE_VERSION !== "v1", true);
assert.deepEqual(await readAnalysis("userA", old), { ok: true, value: { analysis: null } }, "unversioned cache = not generated");
const regenerated = await generateAnalysis("userA", old, "es", false);
assert.equal(regenerated.ok && regenerated.value.generated, true, "old analysis triggers the automatic generation");
assert.equal(w.aiCalls, 1);
assert.equal(regenerated.value.analysis.strengths[0].title, "S");
assert.equal(typeof regenerated.value.analysis.version, "number");
assert.equal((await readAnalysis("userA", old)).value.analysis.strengths[0].title, "S", "the new version replaces the old one");

console.error = originalError;
console.log("business-analysis selfcheck ok");
