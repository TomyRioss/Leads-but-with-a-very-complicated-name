// Run: node --experimental-strip-types lib/server/teams/send-accounts.selfcheck.mjs
// Cuenta de envío en el servidor: un vendedor NUNCA usa la cuenta del negocio sin el toggle del dueño (ni sin conexión); dueño y admin siempre el negocio.
// PocketBase, Google y el worker de WhatsApp son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const s = globalThis.__acc;
      const method = init.method ?? "GET";
      const url = decodeURIComponent(path.replace(/\\+/g, " "));
      if (method === "PATCH") { s.patches.push({ path, body: JSON.parse(init.body) }); return {}; }
      if (url.startsWith("/api/collections/businesses/records/")) return { sellers_use_gmail: s.toggle.gmail, sellers_use_whatsapp: s.toggle.whatsapp };
      if (url.startsWith("/api/collections/business_members/records?")) {
        const user = url.match(/user = "([^"]+)"/)?.[1];
        const row = s.members[user];
        return { items: row ? [{ id: "member00000001", ...row }] : [] };
      }
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/google-connections": `
    export const hasGmail = async (user, business) => globalThis.__acc.gmailBusiness;
    export const hasPersonalGmail = async (user) => globalThis.__acc.gmailOwn.has(user);`,
  "@/lib/server/whatsapp": `
    export const isWhatsAppConnected = async (user, business, personal) => { globalThis.__acc.waCalls.push({ user, personal }); return personal ? globalThis.__acc.waOwn.has(user) : globalThis.__acc.waBusiness; };`,
  // Varios números: sin la migración (o sin `pick` en el estado) el resolvedor devuelve "legacy" y rige la regla anterior.
  "@/lib/server/whatsapp-numbers": `
    export const pickSendNumber = async (input) => { globalThis.__acc.pickCalls.push(input); return globalThis.__acc.pick === undefined ? "legacy" : globalThis.__acc.pick; };`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { resolveSendAccount, canSendVia, setMemberAccount, parseSellerChannelsPatch, ownWhatsApp } = await import("./send-accounts.ts");

const OWNER = "owner0000000001";
const SELLER = "seller000000001";
const ADMIN = "admin0000000001";
const BIZ = "biz000000000001";
const state = (patch = {}) => (globalThis.__acc = {
  toggle: { gmail: false, whatsapp: false },
  gmailBusiness: true, waBusiness: true, gmailOwn: new Set(), waOwn: new Set(),
  members: { [SELLER]: { role: "seller" }, [ADMIN]: { role: "admin" } },
  patches: [], waCalls: [], pickCalls: [], pick: undefined,
  ...patch,
});
const ctx = (actorId, businessId = BIZ) => ({ actorId, ownerId: OWNER, businessId });
// payerId = el dueño (plan que paga): lo que envía un vendedor, de cuenta propia o del negocio, cuenta en el cupo mensual del dueño.
const BUSINESS = { userId: OWNER, businessId: BIZ, personal: false, payerId: OWNER };
const OWN = { userId: SELLER, businessId: undefined, personal: true, payerId: OWNER };

// Dueño y admin: siempre la cuenta del negocio, sin importar toggles.
state();
for (const channel of ["email", "whatsapp"]) {
  assert.deepEqual(await resolveSendAccount(channel, ctx(OWNER)), BUSINESS, `${channel} dueño`);
  assert.deepEqual(await resolveSendAccount(channel, ctx(undefined)), BUSINESS, `${channel} sin actor = dueño`);
  assert.deepEqual(await resolveSendAccount(channel, ctx(ADMIN)), BUSINESS, `${channel} admin`);
}
state({ gmailBusiness: false, waBusiness: false });
assert.equal(await resolveSendAccount("email", ctx(OWNER)), null, "negocio sin Gmail conectado");
assert.equal(await resolveSendAccount("whatsapp", ctx(ADMIN)), null, "negocio sin WhatsApp vinculado");

// Vendedor con toggles apagados (default): nunca el negocio, aunque esté conectado y lo haya elegido.
state({ members: { [SELLER]: { role: "seller", gmail_account: "business", whatsapp_account: "business" } } });
assert.equal(await resolveSendAccount("email", ctx(SELLER)), null, "toggle off y sin cuenta propia: nada");
assert.equal(await resolveSendAccount("whatsapp", ctx(SELLER)), null);
assert.equal(await canSendVia("email", ctx(SELLER)), false);
state({ members: { [SELLER]: { role: "seller", gmail_account: "business", whatsapp_account: "business" } }, gmailOwn: new Set([SELLER]), waOwn: new Set([SELLER]) });
assert.deepEqual(await resolveSendAccount("email", ctx(SELLER)), OWN, "eligió negocio pero el dueño no lo habilitó: cae a la suya");
assert.deepEqual(await resolveSendAccount("whatsapp", ctx(SELLER)), OWN);

// Toggle encendido: automático sin cuenta propia = negocio; con cuenta propia = la suya; la elección manda.
state({ toggle: { gmail: true, whatsapp: false } });
assert.deepEqual(await resolveSendAccount("email", ctx(SELLER)), BUSINESS, "habilitado y sin cuenta propia: el negocio");
assert.equal(await resolveSendAccount("whatsapp", ctx(SELLER)), null, "WhatsApp sigue apagado aunque Gmail esté encendido");
state({ toggle: { gmail: true, whatsapp: true }, gmailOwn: new Set([SELLER]), members: { [SELLER]: { role: "seller" } } });
assert.deepEqual(await resolveSendAccount("email", ctx(SELLER)), OWN, "automático con cuenta propia: la suya");
state({ toggle: { gmail: true, whatsapp: true }, gmailOwn: new Set([SELLER]), members: { [SELLER]: { role: "seller", gmail_account: "business" } } });
assert.deepEqual(await resolveSendAccount("email", ctx(SELLER)), BUSINESS, "eligió el negocio y está habilitado");
state({ toggle: { gmail: true, whatsapp: true }, gmailBusiness: false, gmailOwn: new Set([SELLER]), members: { [SELLER]: { role: "seller", gmail_account: "business" } } });
assert.deepEqual(await resolveSendAccount("email", ctx(SELLER)), OWN, "negocio sin conectar: usa la suya");
state({ toggle: { gmail: true, whatsapp: true }, members: { [SELLER]: { role: "seller", gmail_account: "own" } } });
assert.equal(await resolveSendAccount("email", ctx(SELLER)), null, "eligió la suya sin conectarla: no salta al negocio");

// Cupo mensual: la sesión propia de WhatsApp del vendedor se consulta/usa bajo la cuenta del dueño (payer), nunca bajo la del vendedor.
state({ toggle: { gmail: true, whatsapp: true }, waOwn: new Set([SELLER]) });
const ownWa = await resolveSendAccount("whatsapp", ctx(SELLER));
assert.deepEqual(ownWa, OWN);
assert.equal(ownWhatsApp(ownWa), OWNER, "worker: owner de la sesión propia = dueño (suma al cupo del negocio)");
assert.equal(ownWhatsApp(await resolveSendAccount("whatsapp", ctx(OWNER))), false, "dueño: sesión del negocio");
assert.ok(globalThis.__acc.waCalls.some((call) => call.user === SELLER && call.personal === OWNER), "la conexión propia se verifica con el dueño como payer");
assert.ok(!globalThis.__acc.waCalls.some((call) => call.personal === SELLER), "nunca la cuenta del vendedor como owner");

// Varios números (migración 1798800000): el número elegido manda y su sesión viaja en la cuenta resuelta.
const REF = { sessionId: "sess00000000001", payerId: OWNER };
state({ pick: { number: { id: "num000000000001", kind: "personal" }, ref: REF } });
const viaPersonal = await resolveSendAccount("whatsapp", ctx(ADMIN));
assert.deepEqual(viaPersonal, { userId: ADMIN, businessId: undefined, personal: true, payerId: OWNER, waSession: REF }, "personal: sesión del número, cupo del dueño");
assert.deepEqual(ownWhatsApp(viaPersonal), REF, "el worker recibe la sesión del número");
assert.deepEqual(globalThis.__acc.pickCalls[0].viewer, { userId: ADMIN, role: "admin", sellersUseBusiness: false });
state({ pick: { number: { id: "num000000000002", kind: "business" }, ref: REF } });
assert.deepEqual(await resolveSendAccount("whatsapp", ctx(OWNER)), { userId: OWNER, businessId: BIZ, personal: false, payerId: OWNER, waSession: REF }, "negocio: sesión del número");
state({ pick: null });
assert.equal(await resolveSendAccount("whatsapp", ctx(OWNER)), null, "sin número usable: needs_whatsapp");
state({ pick: { number: { id: "num000000000003", kind: "business" }, ref: REF }, toggle: { gmail: false, whatsapp: true }, members: { [SELLER]: { role: "seller", whatsapp_account: "own" } } });
await resolveSendAccount("whatsapp", ctx(SELLER));
assert.deepEqual(globalThis.__acc.pickCalls[0].viewer, { userId: SELLER, role: "seller", sellersUseBusiness: true }, "el toggle del dueño llega al selector de números");
assert.equal(globalThis.__acc.pickCalls[0].legacySelection, "own", "la elección anterior del vendedor orienta el orden");
state({ pick: { number: { id: "num000000000004", kind: "business" }, ref: REF } });
assert.equal(await resolveSendAccount("whatsapp", ctx("stranger0000001")), null, "sin membresía: nunca se pregunta por números");
assert.equal(globalThis.__acc.pickCalls.length, 0);
assert.deepEqual(await resolveSendAccount("email", ctx(OWNER)), BUSINESS, "el correo no usa números de WhatsApp");

// Sin membresía activa (quitado o ajeno) o sin negocio de referencia: nunca la cuenta del dueño.
state({ toggle: { gmail: true, whatsapp: true }, members: {} });
assert.equal(await resolveSendAccount("email", ctx(SELLER)), null, "miembro quitado");
state({ toggle: { gmail: true, whatsapp: true } });
assert.equal(await resolveSendAccount("email", { actorId: SELLER, ownerId: OWNER, businessId: undefined }), null, "dato sin negocio");

// Elección guardada: solo vendedores; "business" exige el toggle del dueño.
state();
assert.deepEqual(await setMemberAccount(SELLER, BIZ, "email", "business"), { ok: false, status: 403, code: "business_account_not_allowed" });
assert.equal(globalThis.__acc.patches.length, 0, "nada se guarda si no está permitido");
const own = await setMemberAccount(SELLER, BIZ, "email", "own");
assert.equal(own.ok, true);
assert.deepEqual(globalThis.__acc.patches.at(-1).body, { gmail_account: "own" });
state({ toggle: { gmail: false, whatsapp: true } });
assert.equal((await setMemberAccount(SELLER, BIZ, "whatsapp", "business")).ok, true);
assert.deepEqual(globalThis.__acc.patches.at(-1).body, { whatsapp_account: "business" });
assert.equal((await setMemberAccount(ADMIN, BIZ, "email", "own")).ok, false, "el admin no guarda elección");
assert.equal((await setMemberAccount(OWNER, BIZ, "email", "own")).ok, false, "el dueño tampoco");
assert.equal((await setMemberAccount("stranger0000001", BIZ, "email", "own")).ok, false);

// Body del PATCH de toggles.
assert.deepEqual(parseSellerChannelsPatch({ gmail: true }), { gmail: true });
assert.deepEqual(parseSellerChannelsPatch({ gmail: false, whatsapp: true }), { gmail: false, whatsapp: true });
for (const bad of [null, [], {}, "x", { gmail: "yes" }, { whatsapp: 1 }, { other: true }]) assert.equal(parseSellerChannelsPatch(bad), null);

console.log("send-accounts selfcheck ok");
