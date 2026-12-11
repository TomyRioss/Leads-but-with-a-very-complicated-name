// Run: node --experimental-strip-types lib/server/send-accounts-scope.selfcheck.mjs
// send-accounts.ts real (PocketBase, Gmail y WhatsApp falsos): un vendedor del SEGUNDO negocio del dueño ve y usa la cuenta del negocio
// de ESE negocio (dueño + negocio compartido), nunca la del vendedor, la del primer negocio ni la del negocio activo del dueño.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `export class PocketBaseRequestError extends Error { constructor(status) { super(String(status)); this.status = status; } }
    export const pocketBaseFetch = async (path) => globalThis.__pb(path);`,
  "@/lib/server/google-connections": `export const hasGmail = async (userId, businessId) => globalThis.__conn("email", userId, businessId);
    export const hasPersonalGmail = async () => false;`,
  // Varios números: sin la migración el resolvedor cae a la regla anterior ("legacy").
  "@/lib/server/whatsapp-numbers": `export const pickSendNumber = async () => "legacy";`,
  "@/lib/server/whatsapp": `export const isWhatsAppConnected = async (userId, businessId, personal = false) => personal ? false : globalThis.__conn("whatsapp", userId, businessId);`,
  "@/lib/server/teams/access": `export const isId = (value) => typeof value === "string" && /^[a-zA-Z0-9]{1,30}$/.test(value);`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { accountsState, contextOfScope, resolveSendAccount } = await import("./teams/send-accounts.ts");

const OWNER = "owner0000000001";
const SELLER = "seller000000001";
const BIZ1 = "biz100000000001"; // primer negocio del dueño: sin canales conectados
const BIZ2 = "biz200000000002"; // segundo negocio: WhatsApp y Gmail conectados, compartido con el vendedor

const calls = [];
globalThis.__conn = (channel, userId, businessId) => {
  calls.push({ channel, userId, businessId });
  return userId === OWNER && businessId === BIZ2;
};
globalThis.__pb = (path) => {
  const url = new URL(path, "http://pb");
  if (url.pathname.startsWith("/api/collections/businesses/records/")) return { sellers_use_gmail: true, sellers_use_whatsapp: true };
  if (url.pathname === "/api/collections/business_members/records") {
    const filter = url.searchParams.get("filter") ?? "";
    const member = filter.includes(JSON.stringify(SELLER)) && (filter.includes(JSON.stringify(BIZ2)) || filter.includes(JSON.stringify(BIZ1)));
    return { items: member ? [{ id: "member000000001", role: "seller", gmail_account: "business", whatsapp_account: "business" }] : [] };
  }
  throw new Error(`unexpected PocketBase path ${path}`);
};

// Scope del vendedor con el negocio compartido activo (lo que arma resolveBusinessScope): userId = dueño, actorId = vendedor.
const sellerScope = { userId: OWNER, ownerUserId: OWNER, actorId: SELLER, businessId: BIZ2, role: "seller" };
const ctx = contextOfScope(sellerScope);
assert.deepEqual(ctx, { actorId: SELLER, ownerId: OWNER, businessId: BIZ2 });

for (const channel of ["whatsapp", "email"]) {
  calls.length = 0;
  const state = await accountsState(channel, ctx);
  assert.equal(state.businessEnabled, true, `${channel}: toggle del dueño`);
  assert.equal(state.businessConnected, true, `${channel}: la cuenta del negocio compartido figura conectada`);
  assert.equal(state.effective, "business", `${channel}: con "Cuenta del negocio" elegida sale por la del negocio`);
  // La conexión del negocio se consulta con el dueño y el negocio compartido, nunca con el vendedor ni sin negocio (= activo del dueño).
  assert.ok(calls.some((call) => call.userId === OWNER && call.businessId === BIZ2), `${channel}: consulta dueño + negocio compartido`);
  assert.ok(!calls.some((call) => call.userId === SELLER && call.businessId !== undefined), `${channel}: nunca el negocio con el id del vendedor`);
  assert.ok(!calls.some((call) => call.userId === OWNER && call.businessId === undefined), `${channel}: nunca el negocio activo del dueño`);
  // Envío real: misma resolución.
  assert.deepEqual(await resolveSendAccount(channel, ctx), { userId: OWNER, businessId: BIZ2, personal: false, payerId: OWNER });
}

// El negocio del lead manda (contextOfScope con override): el primer negocio no tiene canales → sin cuenta, no cae al segundo.
const firstCtx = contextOfScope(sellerScope, BIZ1);
assert.equal(firstCtx.businessId, BIZ1);
assert.equal((await accountsState("whatsapp", firstCtx)).businessConnected, false);
assert.equal(await resolveSendAccount("whatsapp", firstCtx), null);

// Miembro sin negocio de referencia: nunca se cuelga de la cuenta del dueño.
assert.equal(await resolveSendAccount("whatsapp", { actorId: SELLER, ownerId: OWNER, businessId: undefined }), null);

console.log("send-accounts-scope selfcheck ok");
