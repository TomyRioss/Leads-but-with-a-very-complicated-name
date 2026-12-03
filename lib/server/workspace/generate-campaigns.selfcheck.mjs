// Headless self-check of POST /api/sales-campaigns/generate (use case). No network, no PocketBase, no AI.
// Run: node lib/server/workspace/generate-campaigns.selfcheck.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

// Stubs: repository in memory (records createCampaign), runCampaigns fake (queue / throw). rate-limit and mapping are real.
const stubs = {
  "server-only": "export {};",
  "@/lib/server/workspace/repository": `
    const db = globalThis.__db;
    export async function getBusiness(userId, id) { const b = db.businesses.get(id); return b && b.user === userId ? b.business : null; }
    export async function listCampaigns(userId, businessId) {
      const delay = db.listDelays.shift();
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return db.campaigns.filter((c) => c.user === userId && c.business === businessId).map((c) => ({ id: c.id, businessId: c.business, name: c.name }));
    }
    export async function createCampaign(record) {
      db.creates.push(record);
      if (db.failCreates) throw new Error("pb down");
      const id = "c" + String(db.campaigns.length).padStart(14, "0");
      db.campaigns.push({ id, ...record });
      return id;
    }`,
  "@/lib/server/teams/activity": `export const logTeamActivity = (...args) => { (globalThis.__activity ??= []).push(args); };`,
  "@/lib/server/explore/campaigns": `
    export async function runCampaigns(product, competitors, locale) {
      const ai = globalThis.__ai;
      ai.calls.push({ product, competitors, locale });
      if (ai.onCall) ai.onCall();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const next = ai.queue.length ? ai.queue.shift() : ai.result;
      if (next instanceof Error) throw next;
      return structuredClone(next);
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

const db = { businesses: new Map(), campaigns: [], creates: [], failCreates: false, listDelays: [] };
const ai = { calls: [], queue: [], result: [], onCall: null };
globalThis.__db = db;
globalThis.__ai = ai;
const reset = () => { ai.calls.length = 0; ai.queue.length = 0; db.creates.length = 0; db.failCreates = false; db.listDelays.length = 0; ai.onCall = null; };

const { generateCampaigns } = await import("./generate-campaigns.ts");

const id = (n) => "b" + String(n).padStart(14, "0");
const addBusiness = (n, user) => {
  db.businesses.set(id(n), {
    user,
    business: {
      id: id(n), name: `Biz ${n}`, domain: "biz.com", summary: "Sum", location: "Argentina", country: "Argentina",
      headline: "Head", valueProps: ["v"], buyerSearches: ["s"], competitors: [{ name: "C", domain: "c.com" }], created: "",
    },
  });
  return id(n);
};
const campaign = (name, fit) => ({ name, icon: "store", fit, pitch: "p", pain: "x", criteria: ["a"], examples: ["e"], keywords: ["k"] });
const originalError = console.error;
const errors = [];
console.error = (...args) => errors.push(args);

// User A: 5 generations allowed per hour; user B: own business for the 404 case. Each scenario uses its own user when it needs a fresh budget.
// 1) Unknown business and someone else's business → 404, no AI call.
reset();
const foreign = addBusiness(1, "userB");
assert.deepEqual(await generateCampaigns("userA", id(999), "es"), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await generateCampaigns("userA", foreign, "es"), { ok: false, status: 404, code: "not_found" });
assert.equal(ai.calls.length, 0);

// 2) Existing campaigns → generated:false, no AI call, no create.
reset();
const withCampaigns = addBusiness(2, "userA");
db.campaigns.push({ id: "c00000000000099", user: "userA", business: withCampaigns, name: "Old" });
const existing = await generateCampaigns("userA", withCampaigns, "es");
assert.equal(existing.ok, true);
assert.equal(existing.value.generated, false);
assert.deepEqual(existing.value.campaigns.map((c) => c.name), ["Old"]);
assert.equal(ai.calls.length, 0);
assert.equal(db.creates.length, 0);

// 3) Success → creates one record per campaign with the business id and batches:[]; returns the stored list, generated:true.
reset();
const fresh = addBusiness(3, "userA");
ai.result = [campaign("Restaurants", 90), campaign("Gyms", 70)];
const created = await generateCampaigns("userA", fresh, "en");
assert.equal(created.ok, true);
assert.equal(created.value.generated, true);
assert.deepEqual(created.value.campaigns.map((c) => c.name).sort(), ["Gyms", "Restaurants"]);
assert.equal(db.creates.length, 2);
for (const record of db.creates) {
  assert.equal(record.business, fresh);
  assert.equal(record.user, "userA");
  assert.deepEqual(record.batches, []);
}
assert.equal(ai.calls.length, 1);
assert.equal(ai.calls[0].locale, "en");
assert.deepEqual(ai.calls[0].product, { name: "Biz 3", domain: "biz.com", summary: "Sum", location: "Argentina", country: "Argentina" });
assert.deepEqual(ai.calls[0].competitors, { headline: "Head", valueProps: ["v"], buyerSearches: ["s"], competitors: [{ name: "C", domain: "c.com" }] });
// Second call on the same business: idempotent, no AI.
reset();
const again = await generateCampaigns("userA", fresh, "es");
assert.equal(again.ok && again.value.generated, false);
assert.equal(ai.calls.length, 0);

// 4) AI throws → 502 generate_failed, error logged with the message only.
reset();
errors.length = 0;
ai.queue.push(new Error("OpenRouter responded 500"));
assert.deepEqual(await generateCampaigns("userA", addBusiness(4, "userA"), "es"), { ok: false, status: 502, code: "generate_failed" });
assert.deepEqual(errors, [["Campaigns generate failed", "OpenRouter responded 500"]]);
assert.equal(db.creates.length, 0);

// 5) AI returns nothing → 502, nothing created.
reset();
ai.queue.push([]);
assert.deepEqual(await generateCampaigns("userA", addBusiness(5, "userA"), "es"), { ok: false, status: 502, code: "generate_failed" });
assert.equal(db.creates.length, 0);

// 6) Every create rejected → 502.
reset();
db.failCreates = true;
ai.queue.push([campaign("Bars", 60)]);
assert.deepEqual(await generateCampaigns("userC", addBusiness(6, "userC"), "es"), { ok: false, status: 502, code: "generate_failed" });
assert.equal(db.creates.length, 1);

// 7) Two concurrent calls on the same business → one AI call, same result.
reset();
const concurrent = addBusiness(7, "userD");
ai.result = [campaign("Hotels", 80)];
const [first, second] = await Promise.all([generateCampaigns("userD", concurrent, "es"), generateCampaigns("userD", concurrent, "es")]);
assert.equal(ai.calls.length, 1);
assert.equal(db.creates.length, 1);
assert.deepEqual(first, second);
assert.equal(first.ok && first.value.generated, true);

// 8) Rate limit: userA already spent 3 (success, throw, empty) → 2 more allowed, the 6th in the hour → 429 with no AI call.
reset();
ai.result = [campaign("Shops", 50)];
for (const n of [8, 9]) assert.equal((await generateCampaigns("userA", addBusiness(n, "userA"), "es")).ok, true);
assert.equal(ai.calls.length, 2);
assert.deepEqual(await generateCampaigns("userA", addBusiness(10, "userA"), "es"), { ok: false, status: 429, code: "rate_limited" });
assert.equal(ai.calls.length, 2);
// Idempotent reads are not rate limited (existing campaigns still served).
assert.equal((await generateCampaigns("userA", fresh, "es")).ok, true);

// 9) Same instance, first call slow on its first read: the second call still joins it (inFlight is set before any read).
reset();
const slowRead = addBusiness(11, "userE");
ai.result = [campaign("Bakeries", 75)];
db.listDelays.push(30, 0);
const p1 = generateCampaigns("userE", slowRead, "es");
await new Promise((resolve) => setTimeout(resolve, 5));
const p2 = generateCampaigns("userE", slowRead, "es");
const [slowFirst, slowSecond] = await Promise.all([p1, p2]);
assert.equal(ai.calls.length, 1);
assert.equal(db.creates.length, 1);
assert.deepEqual(slowFirst, slowSecond);

// 10) Another instance creates campaigns while the AI runs: re-read after the AI, nothing created, existing returned (generated:false).
reset();
const raced = addBusiness(12, "userF");
ai.result = [campaign("Pharmacies", 70)];
ai.onCall = () => db.campaigns.push({ id: "c00000000000777", user: "userF", business: raced, name: "Other instance" });
const racedResult = await generateCampaigns("userF", raced, "es");
assert.equal(ai.calls.length, 1);
assert.equal(db.creates.length, 0);
assert.equal(racedResult.ok && racedResult.value.generated, false);
assert.deepEqual(racedResult.value.campaigns.map((c) => c.name), ["Other instance"]);

console.error = originalError;
console.log("generate-campaigns selfcheck ok");
