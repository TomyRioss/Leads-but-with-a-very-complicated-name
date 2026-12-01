// Run: node --experimental-strip-types lib/server/lead-dedupe.selfcheck.mjs
// A business search never delivers nor charges a place the user already got in an earlier batch.
// No network, no database: PocketBase, credits, Apify (fetch) and the other services are in-memory stubs.
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const stubs = {
  "@/lib/server/pocketbase": `
    const db = globalThis.__dedupeDb;
    export const isPocketBaseConfigured = () => true;
    export async function createLeadRecords(batchId, records) {
      for (const record of records) db.saved.push({ ...record, batch: batchId, id: "l" + db.saved.length });
      return { created: records.length, failed: 0, ids: records.map((_, i) => "l" + i) };
    }
    export async function pocketBaseFetch(path, init = {}) {
      const method = init.method || "GET";
      db.calls.push(method + " " + path.split("?")[0]);
      if (path.startsWith("/api/collections/lead_batches/records")) return method === "POST" ? { id: "bnew" } : { items: [] };
      const filter = decodeURIComponent(new URL("http://x" + path).searchParams.get("filter") || "");
      if (filter.startsWith("batch.user")) {
        db.lookups++;
        const user = JSON.parse(filter.match(/^batch\\.user = ("[^"]*")/)[1]);
        const like = [...filter.matchAll(/maps_url ~ ("(?:[^"\\\\]|\\\\.)*")/g)].map((m) => JSON.parse(m[1]).toLowerCase());
        const exact = [...filter.matchAll(/maps_url = ("(?:[^"\\\\]|\\\\.)*")/g)].map((m) => JSON.parse(m[1]));
        const items = db.owned.filter((lead) => lead.user === user &&
          (like.some((token) => lead.maps_url.toLowerCase().includes(token)) || exact.includes(lead.maps_url)));
        return { items: items.map(({ maps_url }) => ({ maps_url })) };
      }
      if (filter.startsWith("batch = ")) return { items: db.saved.filter((lead) => lead.batch === "bnew") };
      throw new Error("unexpected PocketBase call " + method + " " + path);
    }`,
  "@/lib/server/credits": `
    const db = globalThis.__dedupeDb;
    export const CREDITS_PER_LEAD = 1;
    export class InsufficientCreditsError extends Error {}
    export class CreditOperationBusyError extends Error {}
    export async function reserveLeadCredits(userId, count, cost) {
      db.reserved = cost(count);
      return { balance: 100, settle: async (persisted) => { db.charged = cost(Math.min(count, persisted)); return 100 - db.charged; }, release: async () => {} };
    }`,
  "@/lib/server/campaigns": `export async function featurePricing(_feature, base) { return { cost: (n) => n * base }; }`,
  "@/lib/server/geography": `export async function resolveLocation(country, province, district) { return { ok: true, location: { country, province, district, countryCode: "AR" } }; }`,
  "@/lib/server/locale": `export const getTranslator = () => (key) => key;`,
  "@/lib/server/lead-suite-agent": `export const verifyPendingChange = () => null;`,
  "@/lib/server/whatsapp": `export const whatsAppDigits = (v) => String(v || "").replace(/\\D/g, ""); export async function checkWhatsAppNumbers() { return new Map(); }`,
  "@/lib/env-features": `export const isDevOnlyEnabled = () => false;`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (stubs[specifier]) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const db = { owned: [], saved: [], calls: [], lookups: 0, reserved: 0, charged: 0 };
globalThis.__dedupeDb = db;

const { placeIdentity, ownedProbe, ownedLeadsFilter, matchOwned, retryPlaceLimit, chunk, REFILL_MAX_PLACES } = await import("./lead-dedupe.ts");
const { runBusinessSearch } = await import("./business-search.ts");

// ---------- Pure helpers ----------
const pid = (n) => `ChIJplace${String(n).padStart(6, "0")}`;
const searchUrl = (n) => `https://www.google.com/maps/search/?api=1&query=Biz${n}&query_place_id=${pid(n)}`;
assert.equal(placeIdentity(searchUrl(1)), `pid:${pid(1)}`);
assert.equal(placeIdentity("https://example.com/x", pid(2)), `pid:${pid(2)}`, "provider place id wins over the URL");
assert.equal(placeIdentity("https://maps.google.com/?cid=1234567"), "cid:1234567");
assert.equal(placeIdentity("https://example.com/x"), "url:https://example.com/x");
assert.equal(placeIdentity(""), "");
assert.equal(ownedProbe("", ""), null, "nothing to identify: no lookup");
assert.deepEqual(ownedProbe(searchUrl(3)).tokens, [pid(3)]);
assert.deepEqual(ownedProbe("https://example.com/x").tokens, [], "no place id: exact URL match");
const filter = ownedLeadsFilter("u1", [ownedProbe(searchUrl(4)), ownedProbe('https://e.com/"q"')]);
assert.equal(filter, `batch.user = "u1" && (maps_url ~ "${pid(4)}" || maps_url = "https://e.com/\\"q\\"")`, "values quoted, scoped to the user");
// Same place saved with a different URL shape (place-page URL) still matches by its place id.
assert.deepEqual([...matchOwned([ownedProbe(searchUrl(5))], [`https://www.google.com/maps/place/Biz5/?query_place_id=${pid(5).toLowerCase()}`])], [`pid:${pid(5)}`]);
assert.equal(matchOwned([ownedProbe(searchUrl(6))], [searchUrl(7)]).size, 0);
assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
assert.equal(retryPlaceLimit({ asked: 50, remaining: 11, filtered: false, skippedOwned: 11 }), 72, "asks past the first 50");
assert.equal(retryPlaceLimit({ asked: 50, remaining: 11, filtered: false, skippedOwned: 0 }), 0, "no repeats, no filters: no extra pass");
assert.equal(retryPlaceLimit({ asked: 5, remaining: 5, filtered: true, skippedOwned: 0 }), 20, "filters keep their 4x rule");
assert.equal(retryPlaceLimit({ asked: 150, remaining: 100, filtered: true, skippedOwned: 3 }), REFILL_MAX_PLACES, "capped");
assert.equal(retryPlaceLimit({ asked: 5, remaining: 0, filtered: true, skippedOwned: 3 }), 0);

// ---------- runBusinessSearch: dedupe + charge ----------
process.env.APIFY_TOKEN = "test";
let catalog = [];
const apifyCalls = [];
globalThis.fetch = async (url, init) => {
  assert.ok(String(url).startsWith("https://api.apify.com/"), "only the provider is called");
  const body = JSON.parse(init.body);
  apifyCalls.push(body.maxPlacesPerSearch);
  // The provider returns the first `limit` places of the area, in a stable order; this one omits countryCode.
  const items = catalog.slice(0, body.maxPlacesPerSearch).map((n) => ({ title: `Biz${n}`, placeId: pid(n), url: `https://www.google.com/maps/place/Biz${n}/data=!4m2`, address: `Calle ${n}` }));
  return new Response(JSON.stringify(items), { status: 200, headers: { "Content-Type": "application/json" } });
};

async function search({ owned = [], places, count = 5, user = "u1" }) {
  db.owned = owned.map((n) => ({ user: typeof n === "string" ? "u2" : "u1", maps_url: searchUrl(typeof n === "string" ? Number(n) : n) }));
  db.saved = []; db.calls = []; db.lookups = 0; db.reserved = 0; db.charged = 0;
  apifyCalls.length = 0;
  catalog = places;
  const result = await runBusinessSearch({ id: user }, { keywords: ["cafe"], country: "Argentina", count }, { locale: "es" });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const names = result.body.leads.map((lead) => lead.name);
  return { body: result.body, names, charged: db.charged };
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// 1) All new: everything delivered and charged, one provider call, no notice.
{
  const { body, names, charged } = await search({ places: range(1, 20) });
  assert.deepEqual(names, ["Biz1", "Biz2", "Biz3", "Biz4", "Biz5"]);
  assert.equal(charged, 5);
  assert.equal(body.creditsUsed, 5);
  assert.equal(body.skippedOwned, undefined);
  assert.deepEqual(apifyCalls, [5]);
  assert.equal(db.lookups, 1, "one batched lookup for 5 candidates");
}

// 2) Some repeated: repeats never delivered nor charged; one extra pass fills up to N with new places.
{
  const { body, names, charged } = await search({ owned: [1, 3], places: range(1, 20) });
  assert.deepEqual(names, ["Biz2", "Biz4", "Biz5", "Biz6", "Biz7"]);
  assert.equal(charged, 5, "charged only for the 5 new leads");
  assert.equal(body.skippedOwned, 2);
  assert.deepEqual(apifyCalls, [5, 9], "extra pass asks past the places already seen");
}

// 3) Some repeated, provider has no more: delivers fewer and charges fewer.
{
  const { body, names, charged } = await search({ owned: [1, 2], places: range(1, 5) });
  assert.deepEqual(names, ["Biz3", "Biz4", "Biz5"]);
  assert.equal(charged, 3);
  assert.equal(body.creditsUsed, 3);
  assert.equal(body.skippedOwned, 2);
  assert.equal(body.missing, 2);
}

// 4) All repeated: nothing delivered, charge 0.
{
  const { body, names, charged } = await search({ owned: [1, 2, 3, 4, 5], places: range(1, 5) });
  assert.deepEqual(names, []);
  assert.equal(charged, 0, "all repeated: charge 0");
  assert.equal(body.creditsUsed, 0);
  assert.equal(body.skippedOwned, 5);
}

// 5) Another user's leads never count as this user's repeats.
{
  const { body, names, charged } = await search({ owned: ["1", "2"], places: range(1, 20) });
  assert.deepEqual(names, ["Biz1", "Biz2", "Biz3", "Biz4", "Biz5"]);
  assert.equal(charged, 5);
  assert.equal(body.skippedOwned, undefined);
}

// 6) Lookups are batched: 50 candidates in chunks of 25, never one query per lead.
{
  await search({ places: range(1, 60), count: 50 });
  assert.equal(db.lookups, 2);
}

console.log("lead-dedupe selfcheck ok");
