// Run: node --experimental-strip-types lib/server/batch-limits.selfcheck.mjs
// #5 lead_batches counters never exceed 150 (CSV import, Manual batch); #8 send claim is atomic; #9 filter never discards worked leads.
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const stub = `export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
export class PocketBaseAuthError extends Error {}
export const isPocketBaseConfigured = () => true;
export const pocketBaseFetch = (...args) => globalThis.__pb.fetch(...args);
export const pocketBasePublicFetch = pocketBaseFetch;
export const createLeadRecords = (...args) => globalThis.__pb.create(...args);`;
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/server/pocketbase") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { PocketBaseRequestError } = await import("@/lib/server/pocketbase");
const { BATCH_LEAD_CAPACITY, chunkForBatches, isWorkedLead, saveManualLeadRecords } = await import("./lead-suite.ts");
const { claimSend, filterDiscardable } = await import("./leadtita-tools.ts");

// ---- #5: chunks and Manual batches ----
assert.equal(BATCH_LEAD_CAPACITY, 150);
const rows = Array.from({ length: 2000 }, (_, i) => i);
const groups = chunkForBatches(rows);
assert.equal(groups.length, 14);
assert.ok(groups.every((g) => g.length >= 1 && g.length <= 150));
assert.equal(groups.flat().length, 2000);
assert.deepEqual(chunkForBatches([]), []);
assert.equal(chunkForBatches(rows.slice(0, 150)).length, 1);
assert.equal(chunkForBatches(rows.slice(0, 151)).length, 2);

// Fake PocketBase: lead_batches enforce max 150 on both counters like the real collection (400 otherwise).
const batches = [];
let leadIds = 0;
const bad = () => new PocketBaseRequestError("max", 400);
globalThis.__pb = {
  create: async (_batchId, records) => ({ created: records.length, failed: 0, ids: records.map(() => String(++leadIds)) }),
  fetch: async (path, init = {}) => {
    const method = init.method ?? "GET";
    if (path.startsWith("/api/collections/lead_batches/records?")) {
      return { items: batches.filter((b) => b.result_count < 150 && b.requested_count < 150).slice(0, 1), page: 1, totalPages: 1 };
    }
    if (method === "POST" && path === "/api/collections/lead_batches/records") {
      const body = JSON.parse(init.body);
      if (body.requested_count > 150 || body.requested_count < 1 || body.result_count > 150) throw bad();
      const row = { id: `b${batches.length + 1}`, ...body };
      batches.push(row);
      return { id: row.id };
    }
    if (method === "PATCH" && path.startsWith("/api/collections/lead_batches/records/")) {
      const row = batches.find((b) => path.endsWith(`/${b.id}`));
      const body = JSON.parse(init.body);
      const next = { ...row };
      for (const [key, value] of Object.entries(body)) {
        if (key.endsWith("+")) next[key.slice(0, -1)] += value; else next[key] = value;
      }
      if (next.result_count > 150 || next.requested_count > 150) throw bad();
      Object.assign(row, next);
      return row;
    }
    throw new Error(`unexpected ${method} ${path}`);
  },
};

const scope = { userId: "u1", businessId: "biz1" };
const total = 400;
const result = await saveManualLeadRecords(scope, Array.from({ length: total }, (_, i) => ({ name: `L${i}` })));
assert.equal(result.created, total);
assert.equal(result.failed, 0);
assert.equal(batches.length, 3);
for (const batch of batches) {
  assert.ok(batch.result_count <= 150 && batch.requested_count <= 150);
  assert.equal(batch.requested_count, batch.result_count, "counters stay consistent");
}
assert.equal(batches.reduce((sum, b) => sum + b.result_count, 0), total);
// More leads later: tops up the partly filled batch (100/150) before opening another.
await saveManualLeadRecords(scope, Array.from({ length: 60 }, (_, i) => ({ name: `M${i}` })));
assert.equal(batches.length, 4);
assert.equal(batches[2].result_count, 150);
assert.equal(batches[3].result_count, 10);
assert.ok(batches.every((b) => b.requested_count === b.result_count));

// ---- #9: worked leads are never discarded (nor refunded) ----
assert.equal(isWorkedLead({ contactStatus: "", lastContactedAt: "" }), false);
assert.equal(isWorkedLead({ contactStatus: "not_contacted" }), false);
assert.equal(isWorkedLead({ contactStatus: "contacted" }), true);
assert.equal(isWorkedLead({ contactStatus: "won" }), true);
assert.equal(isWorkedLead({ contactStatus: "", lastContactedAt: "2026-12-01T10:00:00.000Z" }), true);
const lead = (id, phone, contactStatus = "", lastContactedAt = "") => ({ id, name: id, phone, email: "", website: "", category: "", address: "", creditCost: 1, contactStatus, lastContactedAt });
const rules = [{ field: "phone", op: "starts_with", value: "+56" }];
const discard = filterDiscardable([
  lead("keep-match", "+56 9 1"),
  lead("drop-fresh", "+54 11 1"),
  lead("keep-contacted", "+54 11 2", "contacted"),
  lead("keep-replied", "+54 11 3", "replied"),
  lead("keep-logged", "+54 11 4", "", "2026-12-01T10:00:00.000Z"),
  lead("drop-fresh-2", "", "not_contacted"),
], rules);
assert.deepEqual(discard.map((l) => l.id), ["drop-fresh", "drop-fresh-2"]);
assert.equal(discard.reduce((sum, l) => sum + l.creditCost, 0), 2, "refund covers only the discarded fresh leads");

// ---- #8: claimSend is atomic per card ----
const claims = new Map();
globalThis.__pb = {
  fetch: async (path, init = {}) => {
    const method = init.method ?? "GET";
    if (method === "POST") {
      const body = JSON.parse(init.body);
      const key = `${body.kind}:${body.key_hash}`;
      await new Promise((r) => setTimeout(r, 5));
      if (claims.has(key)) throw new PocketBaseRequestError("unique", 400);
      const id = `c${claims.size + 1}`;
      claims.set(key, id);
      return { id };
    }
    if (method === "DELETE") {
      const id = decodeURIComponent(path.split("/").pop());
      for (const [key, value] of claims) if (value === id) claims.delete(key);
      return null;
    }
    const filter = new URL(`http://x${path}`).searchParams.get("filter");
    const [, kind, hash] = filter.match(/kind = "(.+?)" && key_hash = "(.+?)"/);
    return { items: claims.has(`${kind}:${hash}`) ? [{ id: claims.get(`${kind}:${hash}`) }] : [] };
  },
};
const card = { v: 1, uid: "u1", kind: "send_email", leadId: "l1", leadName: "L", data: {}, extra: { to: "a@b.cl", subject: "s", body: "b" }, iat: 1000, exp: 2000 };
const [first, second] = await Promise.all([claimSend("owner1", card), claimSend("owner1", card)]);
assert.deepEqual([first.won, second.won].sort(), [false, true], "exactly one concurrent confirmation sends");
const other = await claimSend("owner1", { ...card, leadId: "l2" });
assert.equal(other.won, true, "a different card is independent");
const winner = first.won ? first : second;
await winner.release();
assert.equal((await claimSend("owner1", card)).won, true, "a released claim (failed send) can be confirmed again");

console.log("batch-limits selfcheck ok");
