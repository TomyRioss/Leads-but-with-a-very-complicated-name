// Run: node --experimental-strip-types lib/server/whatsapp-monthly-limit.selfcheck.mjs
// El worker no tiene tope fijo: la app manda en CADA llamada de sesión el tope mensual efectivo de la cuenta (getPlanLimits del dueño que paga,
// planes personalizados incluidos: 200, 501, 11029...). La sesión propia de un vendedor viaja con el tope del dueño. Si el plan no se puede
// resolver la llamada va sin tope (el worker conserva el último que conocía o no envía). PocketBase, workspace y el worker son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "libphonenumber-js/min": "export const parsePhoneNumberFromString = () => null;",
  "@/lib/server/lead-suite": "export const getUserLead = async () => null;",
  "@/lib/server/pocketbase": "export const pocketBaseFetch = async () => ({});",
  "@/lib/server/usage-limits": "export const getPlanLimits = async (id) => { globalThis.__planReads.push(id); const v = globalThis.__plans[id]; if (v === 'down') throw new Error('pb down'); return { whatsappMonthly: v ?? 100 }; };",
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
const A = "ownerA000000001"; // plan personalizado de 200
const B = "ownerB000000001"; // 501
const C = "ownerC000000001"; // 11029
const D = "ownerD000000001"; // plan caído
const SELLER = "seller000000001";
globalThis.__plans = { [A]: 200, [B]: 501, [C]: 11029, [D]: "down" };
globalThis.__planReads = [];
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: new URL(String(url)), method: init.method ?? "GET" });
  return new Response(JSON.stringify({ status: "connected", qr: null, phone: null, sentThisMonth: 0, monthlyLimit: 0, queued: 0, queued_refs: [], duplicates: [], invalid: [], etaSeconds: 0 }), { status: 200 });
};
const { enqueueWhatsApp, getWhatsAppSession, getWhatsAppMessageStatus, startWhatsAppSession, workerMonthlyLimit, workerSessionPath } = await import("./whatsapp.ts");
const last = () => calls.at(-1).url;
const items = [{ ref: "a".repeat(40), leadId: "lead00000000001", phone: "5491155550000", text: "hola" }];

// Sesión del negocio: owner = dueño y limit = tope de SU plan, para cualquier valor.
for (const [owner, limit] of [[A, 200], [B, 501], [C, 11029]]) {
  await getWhatsAppSession(owner);
  assert.equal(last().searchParams.get("owner"), owner);
  assert.equal(last().searchParams.get("limit"), String(limit), `plan de ${limit}`);
}
// Todas las llamadas de sesión lo llevan (enqueue, estado de un mensaje, arranque).
await enqueueWhatsApp(B, items);
assert.equal(last().searchParams.get("limit"), "501");
await getWhatsAppMessageStatus(B, "b".repeat(40));
assert.equal(last().searchParams.get("limit"), "501");
await startWhatsAppSession(C);
assert.equal(last().searchParams.get("limit"), "11029");

// Sesión propia de un vendedor: clave = vendedor, owner = dueño que paga, y el tope es el del dueño (no el del vendedor).
await enqueueWhatsApp(SELLER, items, undefined, A);
assert.equal(last().pathname, `/sessions/${SELLER}/messages`);
assert.equal(last().searchParams.get("owner"), A);
assert.equal(last().searchParams.get("limit"), "200", "el vendedor consume el cupo del plan del dueño");

// El plan se lee una vez por dueño en una ventana corta (no una lectura por llamada).
globalThis.__planReads.length = 0;
for (let i = 0; i < 5; i++) await getWhatsAppSession(A);
assert.equal(globalThis.__planReads.length, 0, "cacheado");

// Plan que no se puede resolver: la llamada sale sin tope (nunca se inventa uno) y no se rompe.
await getWhatsAppSession(D);
assert.equal(last().searchParams.get("owner"), D);
assert.equal(last().searchParams.has("limit"), false);
assert.equal(await workerMonthlyLimit("bad"), undefined);

// Planes ilimitados / enormes se acotan al máximo del worker; el path rechaza valores no enteros.
globalThis.__plans.ownerE000000001 = Infinity;
assert.equal(await workerMonthlyLimit("ownerE000000001"), 1_000_000);
assert.equal(workerSessionPath("biz000000000001", A, "", undefined, 1.5).includes("limit="), false);
assert.equal(workerSessionPath("biz000000000001", A, "", undefined, -1).includes("limit="), false);
assert.match(workerSessionPath("biz000000000001", A, "/messages", undefined, 0), /limit=0$|limit=0&/, "0 es un tope válido (cuenta sin cupo)");

console.log("whatsapp-monthly-limit selfcheck ok");
