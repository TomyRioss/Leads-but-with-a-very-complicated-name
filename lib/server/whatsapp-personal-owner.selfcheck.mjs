// Run: node --experimental-strip-types lib/server/whatsapp-personal-owner.selfcheck.mjs
// El worker cuenta el cupo mensual por `owner`. La sesión PROPIA de un vendedor (clave = su id) debe viajar con owner = el dueño del negocio
// (payer): así sus envíos y su cola suman al medidor del plan del dueño, igual que sus mails. La del negocio sigue con owner = dueño.
// PocketBase, workspace y el worker son falsos (fetch).
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "libphonenumber-js/min": "export const parsePhoneNumberFromString = () => null;",
  "@/lib/server/lead-suite": "export const getUserLead = async () => null;",
  "@/lib/server/pocketbase": "export const pocketBaseFetch = async () => ({});",
  "@/lib/server/usage-limits": "export const getPlanLimits = async () => ({ whatsappMonthly: 501 });",
  "@/lib/server/workspace/active": "export const getActiveBusinessId = async () => 'biz000000000001';",
  "@/lib/server/workspace/repository": "export const getBusiness = async (user, id) => ({ id }); export const listOwnedBusinesses = async () => [];",
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

process.env.WHATSAPP_WORKER_URL = "http://worker.test";
process.env.WHATSAPP_WORKER_SECRET = "x".repeat(40);
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method ?? "GET" });
  return new Response(JSON.stringify({ status: "connected", qr: null, phone: null, sentThisMonth: 3, monthlyLimit: 500, queued: 1, queued_refs: [], queuedList: [], duplicates: [], invalid: [], etaSeconds: 0 }), { status: 200 });
};

const { enqueueWhatsApp, getWhatsAppSession, getWhatsAppMessageStatus, startWhatsAppSession, stopWhatsAppSession, isWhatsAppConnected } = await import("./whatsapp.ts");

const OWNER = "owner0000000001";
const SELLER = "seller000000001";
const BIZ = "biz000000000001";
const last = () => new URL(calls.at(-1).url);
const items = [{ ref: "a".repeat(40), leadId: "lead00000000001", phone: "5491155550000", text: "hola" }];

// Sesión propia: clave = vendedor, owner = dueño (payer) en TODAS las llamadas (si alguna usara otro owner, el worker re-vincularía la cuenta).
await enqueueWhatsApp(SELLER, items, undefined, OWNER);
assert.equal(last().pathname, `/sessions/${SELLER}/messages`);
assert.equal(last().searchParams.get("owner"), OWNER, "enqueue propio suma al cupo del dueño");
await getWhatsAppSession(SELLER, undefined, OWNER);
assert.equal(last().pathname, `/sessions/${SELLER}`);
assert.equal(last().searchParams.get("owner"), OWNER);
await getWhatsAppMessageStatus(SELLER, "b".repeat(40), undefined, OWNER);
assert.equal(last().searchParams.get("owner"), OWNER);
await startWhatsAppSession(SELLER, undefined, OWNER);
assert.equal(last().searchParams.get("owner"), OWNER);
await stopWhatsAppSession(SELLER, undefined, OWNER);
assert.equal(last().searchParams.get("owner"), OWNER);
assert.equal(await isWhatsAppConnected(SELLER, undefined, OWNER), true);
assert.equal(last().searchParams.get("owner"), OWNER);

// Sesión del negocio: clave = negocio, owner = dueño (sin cambios).
await enqueueWhatsApp(OWNER, items, BIZ);
assert.equal(last().pathname, `/sessions/${BIZ}/messages`);
assert.equal(last().searchParams.get("owner"), OWNER);

// El mismo owner en ambas sesiones = la misma cuenta del worker = el medidor "usado este mes" del dueño las incluye.
await assert.rejects(() => enqueueWhatsApp("bad", items, undefined, OWNER), /Invalid user id/);
await assert.rejects(() => enqueueWhatsApp(SELLER, items, undefined, "bad"), /Invalid owner id/);

console.log("whatsapp personal owner selfcheck ok");
