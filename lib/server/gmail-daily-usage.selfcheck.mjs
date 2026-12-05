// Self-check of the Gmail quotas: paid plans have no daily cap (only the monthly one); free keeps 40/day.
// No network: "@/lib/server/pocketbase" is replaced by an in-memory stub.
// Run: node --experimental-strip-types lib/server/gmail-daily-usage.selfcheck.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

const stub = `
export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; this.detail = message; } }
export const db = { plan: null, custom: null, rows: [], seq: 0 };
globalThis.__gmailDb = db;
const first = (filter, key) => new RegExp(key + ' (?:=|>=) "([^"]+)"').exec(filter)?.[1];
export async function pocketBaseFetch(path, init = {}) {
  if (path.startsWith("/api/collections/subscriptions/records")) {
    return { items: db.plan ? [{ plan_id: db.plan, custom_limits: db.custom }] : [] };
  }
  const [base, query = ""] = path.split("?");
  if (base === "/api/collections/gmail_daily_usage/records") {
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      const row = { id: "r" + ++db.seq, ...body };
      db.rows.push(row);
      return row;
    }
    const filter = new URLSearchParams(query).get("filter");
    if (filter.includes("day >=")) {
      const from = first(filter, "day");
      return { items: db.rows.filter((row) => row.day >= from).map((row) => ({ id: row.id, used: row.used })) };
    }
    const day = first(filter, "day");
    return { items: db.rows.filter((row) => row.day === day).map((row) => ({ id: row.id, used: row.used })) };
  }
  const match = /^\\/api\\/collections\\/gmail_daily_usage\\/records\\/(.+)$/.exec(base);
  if (match && init.method === "PATCH") {
    const row = db.rows.find((item) => item.id === match[1]);
    for (const [key, value] of Object.entries(JSON.parse(init.body))) row.used += key.endsWith("+") ? value : -value;
    return { id: row.id, used: row.used };
  }
  throw new Error("unexpected path " + path);
}`;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/server/pocketbase") return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(stub))}, shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(new URL("../../", import.meta.url).href)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const quota = await import(new URL("../gmail-quota.ts", import.meta.url).href);
const { reserveGmailDailyUsage, getGmailUsage } = await import(new URL("./gmail-daily-usage.ts", import.meta.url).href);
const db = globalThis.__gmailDb;
const reset = (plan = null, custom = null) => { db.plan = plan; db.custom = custom; db.rows = []; db.seq = 0; };

// Pure rules.
assert.equal(quota.GMAIL_FREE_DAILY_LIMIT, 40);
assert.equal(quota.gmailDailyCap(false), 40);
assert.equal(quota.gmailDailyCap(true), Infinity);
assert.equal(quota.gmailReservable(100, { hasPlan: false, emailMonthly: Infinity, usedMonth: 0 }), 40);
assert.equal(quota.gmailReservable(100, { hasPlan: true, emailMonthly: 750, usedMonth: 0 }), 100);
assert.equal(quota.gmailReservable(100, { hasPlan: true, emailMonthly: 150, usedMonth: 100 }), 50);
assert.equal(quota.gmailReservable(10, { hasPlan: true, emailMonthly: 150, usedMonth: 150 }), 0);
assert.equal(quota.gmailReservable(500, { hasPlan: true, emailMonthly: Infinity, usedMonth: 9999 }), 500);

// Free account: 40 per day, gets nothing past that.
reset();
let r = await reserveGmailDailyUsage("u1", 100);
assert.equal(r.granted, 40);
assert.equal((await reserveGmailDailyUsage("u1", 1)).granted, 0);
assert.deepEqual(await getGmailUsage("u1"), { used: 40, limit: 40, period: "day" });
await r.settle(30); // 10 unused slots are refunded
assert.equal((await reserveGmailDailyUsage("u1", 50)).granted, 10);

// Starter: no daily cap (150 in a single day is fine), capped at 150 per month.
reset("starter");
r = await reserveGmailDailyUsage("u2", 150);
assert.equal(r.granted, 150);
assert.equal((await reserveGmailDailyUsage("u2", 1)).granted, 0);
assert.deepEqual(await getGmailUsage("u2"), { used: 150, limit: 150, period: "month" });
await r.settle(100);
assert.equal((await reserveGmailDailyUsage("u2", 80)).granted, 50);

// Growth: 750 per month, no daily cap; month sums rows of earlier days.
reset("growth");
db.rows.push({ id: "old", user: "u3", day: new Date().toISOString().slice(0, 7) + "-01", used: 700 });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
if (today.slice(0, 7) + "-01" === today) db.rows[0].day = today; // first of month: same-day row
assert.equal((await reserveGmailDailyUsage("u3", 100)).granted, 50);
assert.equal((await getGmailUsage("u3")).limit, 750);
reset("growth");
assert.equal((await reserveGmailDailyUsage("u3", 750)).granted, 750);

// Custom plan with a monthly override and an unlimited one (>= LIMIT_MAX).
reset("custom", { emailMonthly: 60 });
assert.equal((await reserveGmailDailyUsage("u4", 100)).granted, 60);
reset("custom", { emailMonthly: 1_000_000 });
assert.equal((await reserveGmailDailyUsage("u4", 400)).granted, 400);
assert.deepEqual(await getGmailUsage("u4"), { used: 400, limit: 1_000_000, period: "month" });

console.log("gmail-daily-usage selfcheck ok");
