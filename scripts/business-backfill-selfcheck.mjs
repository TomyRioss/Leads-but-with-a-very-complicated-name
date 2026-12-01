// Run: node scripts/business-backfill-selfcheck.mjs
// Corre pb_migrations/1796310000_backfill_business_lead_suite.js contra un PocketBase falso en memoria.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

class Rec {
  constructor(id, data) { this.id = id; this.data = { ...data }; }
  get(key) { return this.data[key] ?? ""; }
  set(key, value) { this.data[key] = value; }
}

function makeApp(db) {
  const matches = (record, filter, params) => {
    if (!filter) return true;
    if (filter === "active = false") return record.get("active") === false || record.get("active") === "";
    if (filter === "business = ''") return !record.get("business");
    if (filter === "user = {:user}") return record.get("user") === params.user;
    throw new Error(`unsupported filter: ${filter}`);
  };
  return {
    findRecordById(collection, id) {
      const record = db[collection].find((item) => item.id === id);
      if (!record) throw new Error("not found");
      return record;
    },
    findRecordsByFilter(collection, filter, sort, limit, offset, params = {}) {
      const rows = db[collection].filter((record) => matches(record, filter, params));
      const keys = sort.split(",");
      rows.sort((a, b) => keys.map((key) => String(a.get(key) || a.id)).join("|").localeCompare(keys.map((key) => String(b.get(key) || b.id)).join("|")));
      return rows.slice(offset, offset + limit);
    },
    save() {},
  };
}

const source = readFileSync(new URL("../pb_migrations/1796310000_backfill_business_lead_suite.js", import.meta.url), "utf8");
let up;
new Function("migrate", source)((fn) => { up = fn; });

const db = {
  users: [
    new Rec("u1", { active_business: "b2" }),
    new Rec("u2", { active_business: "" }),
    new Rec("u3", { active_business: "bOther" }),
    new Rec("u4", {}),
  ],
  businesses: [
    new Rec("b1", { user: "u1", created: "2026-01-01", active: false }),
    new Rec("b2", { user: "u1", created: "2026-02-01", active: false }),
    new Rec("b3", { user: "u2", created: "2026-03-02", active: false }),
    new Rec("b4", { user: "u2", created: "2026-03-01", active: false }),
    new Rec("bOther", { user: "u2", created: "2026-04-01", active: false }),
    new Rec("b5", { user: "u3", created: "2026-05-01", active: false }),
  ],
  lead_batches: [
    new Rec("lb1", { user: "u1" }),
    new Rec("lb2", { user: "u2" }),
    new Rec("lb3", { user: "u3" }),
    new Rec("lb4", { user: "u4" }),
    new Rec("lb5", { user: "u1", business: "b1" }),
  ],
  leads: [new Rec("l1", { batch: "lb1" }), new Rec("l2", { batch: "lb2" }), new Rec("l4", { batch: "lb4" })],
  lead_contacts: [
    new Rec("c1", { user: "u1", lead: "l1" }),
    new Rec("c2", { user: "u2", lead: "l2" }),
    new Rec("c3", { user: "u4", lead: "l4" }),
    new Rec("c4", { user: "u1", lead: "missing" }),
  ],
  scheduled_messages: [new Rec("s1", { user: "u3" }), new Rec("s2", { user: "u4" })],
  lead_suite_reports: [new Rec("r1", { user: "u2" })],
};

const app = makeApp(db);
up(app);

const business = (collection, id) => db[collection].find((item) => item.id === id).get("business");
assert.ok(db.businesses.every((item) => item.get("active") === true), "all businesses active");
assert.equal(business("lead_batches", "lb1"), "b2", "active_business of the user wins");
assert.equal(business("lead_batches", "lb2"), "b4", "no active: first business by created,id");
assert.equal(business("lead_batches", "lb3"), "b5", "active business of another user is ignored: first of its own");
assert.equal(business("lead_batches", "lb4"), "", "user without businesses stays unassigned");
assert.equal(business("lead_batches", "lb5"), "b1", "already assigned rows are untouched");
assert.equal(business("lead_contacts", "c1"), "b2", "contact takes the business of its lead batch");
assert.equal(business("lead_contacts", "c2"), "b4");
assert.equal(business("lead_contacts", "c3"), "", "no business anywhere: unassigned");
assert.equal(business("lead_contacts", "c4"), "b2", "lead gone: falls back to the user's business");
assert.equal(business("scheduled_messages", "s1"), "b5");
assert.equal(business("scheduled_messages", "s2"), "");
assert.equal(business("lead_suite_reports", "r1"), "b4");

// Idempotente: una segunda corrida no cambia nada.
const snapshot = JSON.stringify(Object.values(db).map((rows) => rows.map((row) => row.data)));
up(app);
assert.equal(JSON.stringify(Object.values(db).map((rows) => rows.map((row) => row.data))), snapshot, "second run is a no-op");

console.log("business backfill selfcheck ok");
