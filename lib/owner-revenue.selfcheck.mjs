// Run: node lib/owner-revenue.selfcheck.mjs
import assert from "node:assert/strict";
import { sumRevenue, summarizeSubscriptions } from "./owner-revenue.ts";

const subs = [
  { plan_id: "starter", status: "authorized", price_ars: 1000 },
  { plan_id: "starter", status: "authorized", price_ars: 1000, is_demo: false },
  { plan_id: "growth", status: "authorized", price_ars: 5000, is_demo: true },
  { plan_id: "growth", status: "authorized", price_ars: 5000 },
  { plan_id: "growth", status: "paused", price_ars: 5000 },
  { plan_id: "growth", status: "paused", price_ars: 5000, is_demo: true },
  { plan_id: "starter", status: "pending", price_ars: 1000 },
];
const result = summarizeSubscriptions(subs);
assert.equal(result.mrrArs, 7000, "MRR excludes demo and non-authorized");
assert.equal(result.activeSubscriptions, 3);
assert.equal(result.pausedSubscriptions, 1);
assert.deepEqual(result.planBreakdown, [{ planId: "starter", count: 2, mrrArs: 2000 }, { planId: "growth", count: 1, mrrArs: 5000 }]);

// Field absent everywhere (migration not applied): same as is_demo = false.
assert.equal(summarizeSubscriptions(subs.map(({ is_demo, ...rest }) => rest)).mrrArs, 12000);
assert.equal(summarizeSubscriptions([]).mrrArs, 0);
assert.equal(summarizeSubscriptions([{ plan_id: "x", status: "authorized" }]).mrrArs, 0, "missing price counts 0");

// MRR en ARS (cobrado) y USD (referencia): ambos excluyen demo, pausadas y no autorizadas.
const priced = [
  { plan_id: "growth", status: "authorized", price_ars: 35000, price_usd: 30 },
  { plan_id: "custom", status: "authorized", price_ars: 0, price_usd: 150 },
  { plan_id: "growth", status: "authorized", price_ars: 75000, price_usd: 50, is_demo: true },
  { plan_id: "growth", status: "paused", price_ars: 75000, price_usd: 50 },
  { plan_id: "starter", status: "authorized", price_ars: 25000 },
];
const pricedResult = summarizeSubscriptions(priced);
assert.equal(pricedResult.mrrArs, 60000);
assert.equal(pricedResult.mrrUsd, 180, "falta price_usd = 0");
assert.equal(summarizeSubscriptions([{ plan_id: "a", status: "authorized", price_usd: 0.1 }, { plan_id: "a", status: "authorized", price_usd: 0.2 }]).mrrUsd, 0.3, "sin ruido de punto flotante");
assert.equal(summarizeSubscriptions([]).mrrUsd, 0);

const payments = [{ amount_ars: 100, subscription: "a" }, { amount_ars: 900, subscription: "demo1" }, { amount_ars: 50 }, { subscription: "a" }];
assert.equal(sumRevenue(payments, new Set(["demo1"])), 150);
assert.equal(sumRevenue(payments, new Set()), 1050);
console.log("owner-revenue selfcheck ok");
