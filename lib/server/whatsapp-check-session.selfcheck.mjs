// Run: node --experimental-strip-types lib/server/whatsapp-check-session.selfcheck.mjs
// Sesión del check de números: primero la del staff (el usuario no necesita conectar la suya); si cae, el WhatsApp propio de quien consulta
// (negocio o cuenta propia del vendedor, resuelto por el caller). Sin ninguna = "not_connected" (409 tipado), distinto de "unavailable" (worker caído, 503).
// PocketBase, workspace y el worker son falsos (fetch).
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "libphonenumber-js/min": "export const parsePhoneNumberFromString = () => null;",
  "@/lib/server/lead-suite": "export const getUserLead = async () => null;",
  "@/lib/server/pocketbase": "export const pocketBaseFetch = async () => ({ items: [{ id: 'staff0000000001' }] });",
  "@/lib/server/usage-limits": "export const getPlanLimits = async () => ({ whatsappMonthly: 501 });",
  "@/lib/server/workspace/active": "export const getActiveBusinessId = async () => 'sbiz00000000001';",
  "@/lib/server/workspace/repository": "export const getBusiness = async (user, id) => ({ id }); export const listOwnedBusinesses = async () => [];",
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const STAFF_BIZ = "sbiz00000000001";
const OWN_BIZ = "mybiz0000000001";
const OWNER = "owner0000000001";
const SELLER = "seller000000001";
const connected = new Set(); // session keys (path ids) the fake worker reports as connected
let workerDown = false;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  if (workerDown) throw new TypeError("fetch failed");
  const u = new URL(String(url));
  calls.push(`${init.method ?? "GET"} ${u.pathname}`);
  if (u.pathname.endsWith("/check")) return new Response(JSON.stringify({ results: { 5491155550000: true } }), { status: 200 });
  const key = u.pathname.split("/")[2];
  return new Response(JSON.stringify({ status: connected.has(key) ? "connected" : "disconnected", qr: null, phone: null, sentThisMonth: 0, monthlyLimit: 500, queued: 0 }), { status: 200 });
};

process.env.WHATSAPP_WORKER_URL = "http://worker.test";
process.env.WHATSAPP_WORKER_SECRET = "x".repeat(40);
const { getWhatsAppCheckState, checkWhatsAppNumbers } = await import("./whatsapp.ts");

let viaCalls = 0;
const viaOwn = (account) => async () => { viaCalls++; return account; };

// 1) Staff down, user has nothing connected: typed "not connected" (not "unavailable").
assert.equal(await getWhatsAppCheckState(viaOwn({ userId: OWNER, businessId: OWN_BIZ })), "not_connected");
assert.equal(await getWhatsAppCheckState(viaOwn(null)), "not_connected", "no usable account (seller w/o toggle) = not connected");
assert.equal(await getWhatsAppCheckState(), "not_connected", "without a fallback provider too");

// 2) Staff down, the business' own session is connected: it does the check (owner = the business owner).
connected.add(OWN_BIZ);
assert.equal(await getWhatsAppCheckState(viaOwn({ userId: OWNER, businessId: OWN_BIZ })), "ok");
calls.length = 0;
const own = await checkWhatsAppNumbers(["5491155550000"], viaOwn({ userId: OWNER, businessId: OWN_BIZ }));
assert.equal(own.get("5491155550000"), true);
assert.ok(calls.includes(`POST /sessions/${OWN_BIZ}/check`), `check ran on the business session: ${calls}`);

// 3) A seller's own session (keyed by the seller, payer = owner) is used the same way.
connected.delete(OWN_BIZ);
connected.add(SELLER);
calls.length = 0;
await checkWhatsAppNumbers(["5491155550000"], viaOwn({ userId: SELLER, personal: OWNER }));
assert.ok(calls.includes(`POST /sessions/${SELLER}/check`), `check ran on the seller's session: ${calls}`);
connected.delete(SELLER);

// 4) checkWhatsAppNumbers with nothing connected throws the typed error.
await assert.rejects(() => checkWhatsAppNumbers(["5491155550000"], viaOwn(null)), { name: "WhatsAppNotConnectedError" });

// 5) Worker down: "unavailable" (503), never confused with "not connected".
workerDown = true;
assert.equal(await getWhatsAppCheckState(viaOwn({ userId: OWNER, businessId: OWN_BIZ })), "unavailable");
workerDown = false;

// 6) Staff connected: it wins and the caller's account is never even resolved.
connected.add(STAFF_BIZ);
connected.add(OWN_BIZ);
viaCalls = 0;
assert.equal(await getWhatsAppCheckState(viaOwn({ userId: OWNER, businessId: OWN_BIZ })), "ok");
assert.equal(viaCalls, 0, "staff session first: the user's account is not resolved");
calls.length = 0;
await checkWhatsAppNumbers(["5491155550000"], viaOwn({ userId: OWNER, businessId: OWN_BIZ }));
assert.ok(calls.includes(`POST /sessions/${STAFF_BIZ}/check`));

// 7) Not configured = unavailable.
delete process.env.WHATSAPP_WORKER_URL;
assert.equal(await getWhatsAppCheckState(), "unavailable");

console.log("whatsapp check session selfcheck ok");
