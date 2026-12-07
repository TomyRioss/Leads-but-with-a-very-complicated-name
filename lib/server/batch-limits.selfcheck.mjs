// Run: node --experimental-strip-types lib/server/batch-limits.selfcheck.mjs
// #5 lead_batches counters never exceed 150 (CSV import, Manual batch); #8 send claim is atomic (send_email, send_email_batch, create_meeting); #9 filter never discards worked leads.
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
// Only leadtita-tools.ts sees these: the real module plus fakes for what applyGoogleAction touches (scope, contacts, Gmail, quota, drafts).
const faked = {
  "@/lib/server/workspace/active": ["resolveBusinessScope"],
  "@/lib/server/lead-suite": ["listLeadContacts", "recordLeadContact", "getUserLead"],
  "@/lib/server/google-gmail": ["sendGmail", "sendGmailBatch"],
  "@/lib/server/gmail-daily-usage": ["reserveGmailDailyUsage"],
  "@/lib/server/teams/send-accounts": ["resolveSendAccount"],
  "@/lib/server/send-caps": ["reserveSend"],
  "@/lib/server/leadtita-drafts": ["markLeadtitaDraftsSent"],
};
const fakeSource = (specifier) => `export * from ${JSON.stringify(root + specifier.slice(2) + ".ts")};\n${faked[specifier].map((name) => `export const ${name} = (...args) => globalThis.__t.${name}(...args);`).join("\n")}`;
const hooks = `const faked = ${JSON.stringify(Object.fromEntries(Object.keys(faked).map((key) => [key, fakeSource(key)])))};
export async function resolve(specifier, context, next) {
  if (faked[specifier] && context.parentURL?.endsWith("/leadtita-tools.ts")) return { url: "data:text/javascript," + encodeURIComponent(faked[specifier]), shortCircuit: true };
  if (specifier === "@/lib/server/pocketbase") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { PocketBaseRequestError } = await import("@/lib/server/pocketbase");
const { BATCH_LEAD_CAPACITY, chunkForBatches, isWorkedLead, saveManualLeadRecords } = await import("./lead-suite.ts");
const { applyGoogleAction, claimSend, filterDiscardable } = await import("./leadtita-tools.ts");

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

// ---- #8b: send_email_batch and create_meeting use the same claim: concurrent confirmations act once ----
const delay = () => new Promise((r) => setTimeout(r, 5));
const state = { sent: [], contacts: [], failSend: false, failRecord: false, granted: null, released: 0 };
globalThis.__t = {
  resolveBusinessScope: async (id) => ({ userId: id, businessId: "biz1" }),
  getUserLead: async () => null,
  listLeadContacts: async (_owner, { leadId }) => { await delay(); return { items: state.contacts.filter((c) => c.leadId === leadId) }; },
  recordLeadContact: async (_owner, input) => { await delay(); if (state.failRecord) throw new Error("db down"); const c = { leadId: input.leadId, channel: input.channel, status: input.status ?? "contacted", message: input.message }; state.contacts.push(c); return c; },
  sendGmail: async (_uid, input) => { await delay(); if (state.failSend) throw new Error("gmail down"); state.sent.push(input.to); return { id: "m", threadId: "t" }; },
  sendGmailBatch: async (uid, items, opts) => {
    const results = [];
    for (let index = 0; index < items.length; index++) {
      try { await opts.send(uid, items[index]); results.push({ index, ok: true }); } catch { results.push({ index, ok: false, error: "failed" }); }
    }
    const sent = results.filter((r) => r.ok).length;
    return { results, sent, failed: results.length - sent, skipped: 0, stoppedBy: null };
  },
  resolveSendAccount: async (_channel, ctx) => ({ userId: ctx.ownerId, businessId: ctx.businessId, personal: false }),
  reserveSend: async (_ctx, requested) => ({ granted: requested, code: null, settle: async () => undefined }),
  reserveGmailDailyUsage: async (_uid, requested) => ({ granted: state.granted ?? requested, settle: async () => undefined }),
  markLeadtitaDraftsSent: async () => undefined,
};
const reset = () => { state.sent.length = 0; state.contacts.length = 0; state.failSend = false; state.failRecord = false; state.granted = null; claims.clear(); };
const batchCard = { v: 1, uid: "u1", kind: "send_email_batch", leadId: "", leadName: "", data: {}, rows: [{ leadId: "l1", to: "a@b.cl", subject: "s", body: "b" }, { leadId: "l2", to: "c@d.cl", subject: "s", body: "b" }], iat: Date.now() - 1000, exp: Date.now() + 60_000 };
const meetingCard = { v: 1, uid: "u1", kind: "create_meeting", leadId: "l1", leadName: "L", data: {}, extra: { title: "Demo", start: new Date(Date.now() + 86_400_000).toISOString(), durationMinutes: 30 }, iat: Date.now() - 1000, exp: Date.now() + 60_000 };

// Batch: two concurrent confirmations of the same card send each row once; the loser reports replayed without effects.
reset();
const batchRuns = await Promise.all([applyGoogleAction("owner1", batchCard), applyGoogleAction("owner1", batchCard)]);
assert.deepEqual(state.sent.slice().sort(), ["a@b.cl", "c@d.cl"], "batch sent exactly once per row");
assert.equal(state.contacts.length, 2, "batch logged exactly once per row");
const batchWinner = batchRuns.find((r) => !r.summary.replayed);
const batchLoser = batchRuns.find((r) => r.summary.replayed);
assert.ok(batchWinner && batchLoser, "one winner, one replayed");
assert.equal(batchWinner.summary.delivered, 2);
assert.deepEqual([batchLoser.summary.delivered, batchLoser.summary.skipped], [0, 2], "loser has no effects");
// A later sequential replay is caught by the log guard (no second send).
const batchLater = await applyGoogleAction("owner1", batchCard);
assert.equal(batchLater.summary.delivered, 0);
assert.equal(state.sent.length, 2);

// Batch: every send fails -> claim released, the card can be confirmed again and sends.
reset();
state.failSend = true;
const batchFailed = await applyGoogleAction("owner1", batchCard);
assert.equal(batchFailed.summary.delivered, 0);
assert.equal(claims.size, 0, "failed batch releases the claim");
state.failSend = false;
assert.equal((await applyGoogleAction("owner1", batchCard)).summary.delivered, 2, "released batch can be confirmed again");
assert.equal(claims.size, 1, "a delivered batch keeps its claim");

// Batch: no quota left -> nothing sent, claim released.
reset();
state.granted = 0;
const batchNoQuota = await applyGoogleAction("owner1", batchCard);
assert.equal(batchNoQuota.summary.limitReached, true);
assert.equal(state.sent.length, 0);
assert.equal(claims.size, 0, "limit-reached batch releases the claim");

// Batch: quota reservation throws -> claim released.
reset();
const realReserve = globalThis.__t.reserveGmailDailyUsage;
globalThis.__t.reserveGmailDailyUsage = async () => { throw new Error("quota down"); };
await assert.rejects(applyGoogleAction("owner1", batchCard), /quota down/);
assert.equal(claims.size, 0, "failed reservation releases the claim");
globalThis.__t.reserveGmailDailyUsage = realReserve;

// Meeting: two concurrent confirmations log one meeting; the loser is replayed without effects.
reset();
const meetingRuns = await Promise.all([applyGoogleAction("owner1", meetingCard), applyGoogleAction("owner1", meetingCard)]);
assert.equal(state.contacts.length, 1, "meeting logged exactly once");
assert.equal(meetingRuns.filter((r) => r.summary.replayed).length, 1);
assert.equal(meetingRuns.filter((r) => r.contact).length, 1);

// Meeting: failing to log releases the claim so the card can be confirmed again.
reset();
state.failRecord = true;
await assert.rejects(applyGoogleAction("owner1", meetingCard), /db down/);
assert.equal(claims.size, 0, "failed meeting releases the claim");
state.failRecord = false;
assert.ok((await applyGoogleAction("owner1", meetingCard)).contact, "released meeting can be confirmed again");

console.log("batch-limits selfcheck ok");
