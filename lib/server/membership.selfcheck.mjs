// Run: node lib/server/membership.selfcheck.mjs
// Asignación manual (créditos del primer mes una sola vez) y renovación mensual idempotente. PocketBase falso en memoria.
import assert from "node:assert/strict";
import { register } from "node:module";

const stubs = {
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(m, s) { super(m); this.status = s; this.detail = m; } }
    export async function pocketBaseFetch(path, init = {}) {
      const db = globalThis.__mdb; const method = init.method ?? "GET"; const body = init.body ? JSON.parse(init.body) : {};
      const idAfter = (prefix) => (path.startsWith(prefix) && !path.includes("?") ? path.slice(prefix.length) : "");
      if (path === "/api/collections/subscriptions/records" && method === "POST") { const row = { id: "sub" + (db.subs.length + 1), ...body }; db.subs.push(row); return row; }
      if (idAfter("/api/collections/subscriptions/records/") && method === "GET") return db.subs.find((s) => s.id === idAfter("/api/collections/subscriptions/records/"));
      if (idAfter("/api/collections/subscriptions/records/") && method === "PATCH") { const row = db.subs.find((s) => s.id === idAfter("/api/collections/subscriptions/records/")); Object.assign(row, body); return row; }
      if (path === "/api/collections/subscription_payments/records" && method === "POST") {
        if (db.payments.some((p) => p.payment_id === body.payment_id)) throw new PocketBaseRequestError("validation_not_unique", 400);
        const row = { id: "pay" + (db.payments.length + 1), ...body }; db.payments.push(row); return row; }
      if (idAfter("/api/collections/subscription_payments/records/") && method === "PATCH") { Object.assign(db.payments.find((p) => p.id === idAfter("/api/collections/subscription_payments/records/")), body); return {}; }
      if (path.startsWith("/api/collections/users/records/")) { if (method === "PATCH") db.credits += body["credits+"] ?? 0; return { credits: db.credits }; }
      throw new Error("unexpected " + method + " " + path);
    }`,
  "@/app/api/owner/_shared": `
    export const findUserSummary = async (id) => ({ id, email: id + "@x.test" });
    export const isNotFound = () => false;
    export async function listRecords(collection, params) {
      const db = globalThis.__mdb;
      if (collection === "subscriptions" && String(params.filter).includes("billing_mode")) {
        const now = Date.now();
        return { items: db.subs.filter((s) => s.billing_mode === "manual" && s.status === "authorized" && s.current_period_end && Date.parse(s.current_period_end.replace(" ", "T")) <= now).slice(0, 50) };
      }
      if (collection === "subscriptions") return { items: db.subs.filter((s) => ["authorized", "paused", "pending"].includes(s.status)).slice(0, 1) };
      return { items: [] };
    }`,
  "@/lib/server/owner-audit": `export const recordOwnerAction = async () => true;`,
  "@/lib/server/mercadopago": `export const createPreapproval = async () => { throw new Error("no MP in selfcheck"); }; export const updatePreapproval = async () => ({}); export const isMercadoPagoConfigured = () => false; export class MercadoPagoError extends Error {}`,
  "@/lib/server/subscriptions": `export const isAlreadyClaimed = (e) => e?.status === 400 && String(e.detail).includes("validation_not_unique"); export const preapprovalIdOf = (r) => (r?.startsWith("mp_") ? r.slice(3) : "");`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(s, c, next) {
  if (Object.hasOwn(stubs, s)) return { url: "data:text/javascript," + encodeURIComponent(stubs[s]), shortCircuit: true };
  if (s.startsWith("@/")) return next(${JSON.stringify(new URL("../../", import.meta.url).href)} + s.slice(2) + ".ts", c);
  return next(s, c);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));
const db = globalThis.__mdb = { subs: [], payments: [], credits: 10 };
const { assignMembership, editMembership, renewManualSubscriptions } = await import("./membership.ts");
const owner = { id: "own", email: "o@x.test" };

// Manual standard assignment: authorized, 350 credits granted once, renewal in one month, no checkout.
const first = await assignMembership({}, owner, { userId: "u1", kind: "standard", planId: "starter", billing: "manual" }, "https://x.test/back");
assert.equal(first.ok, true);
assert.equal(first.value.checkoutUrl, "");
assert.equal(db.subs[0].status, "authorized");
assert.equal(db.subs[0].billing_mode, "manual");
assert.equal(db.subs[0].monthly_credits, 350);
assert.equal(db.credits, 360);
assert.equal(db.payments.length, 1);

// A live subscription blocks a second assignment.
const again = await assignMembership({}, owner, { userId: "u1", kind: "standard", planId: "growth", billing: "manual" }, "https://x.test/back");
assert.equal(again.ok, false);
assert.equal(again.error, "ownerSubscriptionExists");

// USD reference: a standard plan stores the catalog dollar price; the view exposes ARS charged and USD reference.
assert.equal(db.subs[0].price_usd, 15);
assert.equal(db.subs[0].price_ars, 25000);
assert.deepEqual([first.value.membership.priceArs, first.value.membership.priceUsd], [25000, 15]);

// Edit a manual subscription: plan, name, ARS + USD price and credits change together; audit-ready diff stays in one PATCH.
const edited = await editMembership({}, owner, db.subs[0].id, { planId: "custom", name: "Growth 500", price: 35000, priceUsd: 30, credits: 500, limits: { whatsappMonthly: 500 } });
assert.equal(edited.ok, true);
assert.deepEqual([db.subs[0].plan_id, db.subs[0].plan_name, db.subs[0].price_ars, db.subs[0].price_usd, db.subs[0].monthly_credits, db.subs[0].currency], ["custom", "Growth 500", 35000, 30, 500, "ARS"]);
assert.deepEqual([edited.value.priceArs, edited.value.priceUsd], [35000, 30]);
// Pricing in USD only: ARS 0, the dollar amount becomes the stored price.
const usdOnly = await editMembership({}, owner, db.subs[0].id, { price: 0, priceUsd: 40 });
assert.equal(usdOnly.ok, true);
assert.deepEqual([db.subs[0].price_ars, db.subs[0].price, db.subs[0].currency, db.subs[0].price_usd], [0, 40, "USD", 40]);
// Changing to a catalog plan takes the catalog name when none is given.
await editMembership({}, owner, db.subs[0].id, { planId: "growth" });
assert.deepEqual([db.subs[0].plan_id, db.subs[0].plan_name], ["growth", "Growth"]);

// A Mercado Pago subscription keeps the ARS price MP charges; the USD reference and the rest are editable.
db.subs.push({ id: "subMp", user: "u9", status: "authorized", plan_id: "growth", external_reference: "mp_abc", price_ars: 75000, monthly_credits: 1750 });
const locked = await editMembership({}, owner, "subMp", { price: 50000 });
assert.deepEqual([locked.ok, locked.error, locked.status], [false, "ownerMembershipPriceLocked", 409]);
assert.equal(db.subs.at(-1).price_ars, 75000);
const mpOk = await editMembership({}, owner, "subMp", { price: 75000, priceUsd: 55, credits: 2000 });
assert.equal(mpOk.ok, true);
assert.deepEqual([db.subs.at(-1).price_ars, db.subs.at(-1).price_usd, db.subs.at(-1).monthly_credits], [75000, 55, 2000]);
assert.equal(db.subs.at(-1).price, undefined, "MP price/currency fields untouched");
db.subs.pop();

// Mercado Pago not configured -> clear error, nothing created.
db.subs.length = 0;
const mp = await assignMembership({}, owner, { userId: "u2", kind: "custom", spec: { name: "Pro", credits: 10, price: 100, currency: "ARS", limits: {} }, billing: "mercadopago" }, "https://x.test/back");
assert.deepEqual([mp.ok, mp.error], [false, "ownerMembershipPaymentsUnavailable"]);
assert.equal(db.subs.length, 0);

// Renewal: due 2 months ago -> grants the missed months (once each) and moves the date past now. A rerun grants nothing.
db.subs.length = 0; db.payments.length = 0; db.credits = 0;
const monthsAgo = (n) => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10) + " 00:00:00.000Z"; };
db.subs.push({ id: "subA", user: "u1", billing_mode: "manual", status: "authorized", monthly_credits: 100, current_period_end: monthsAgo(2), ends_at: "" });
const run1 = await renewManualSubscriptions(Date.now() + 60_000);
assert.ok(run1.granted >= 2 && run1.granted <= 3, "missed months credited: " + run1.granted);
assert.equal(db.credits, run1.granted * 100);
assert.ok(Date.parse(db.subs[0].current_period_end.replace(" ", "T")) > Date.now(), "next renewal in the future");
const run2 = await renewManualSubscriptions(Date.now() + 60_000);
assert.deepEqual(run2, { renewed: 0, granted: 0, ended: 0 });

// Idempotent claim: the same period never pays twice even if the date patch was lost.
const credits = db.credits;
db.subs[0].current_period_end = monthsAgo(1);
await renewManualSubscriptions(Date.now() + 60_000);
assert.equal(db.credits, credits, "already-claimed month is not credited again");

// Ended: ends_at before the renewal closes the subscription instead of renewing it.
db.subs.length = 0; db.credits = 0;
db.subs.push({ id: "subB", user: "u3", billing_mode: "manual", status: "authorized", monthly_credits: 50, current_period_end: monthsAgo(1), ends_at: monthsAgo(2) });
const run3 = await renewManualSubscriptions(Date.now() + 60_000);
assert.equal(run3.ended, 1);
assert.equal(db.subs[0].status, "canceled");
assert.equal(db.credits, 0);

console.log("membership server selfcheck ok");
