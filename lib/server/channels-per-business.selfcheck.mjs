// Run: node lib/server/channels-per-business.selfcheck.mjs
// WhatsApp y Gmail por negocio (ORQ-1-0186): la sesión del worker es el negocio activo, el state del OAuth de Google
// lleva el negocio y un negocio ajeno se rechaza. PocketBase y el worker son falsos: nada sale de este proceso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  // PocketBase en memoria: users.active_business y businesses.user.
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    const db = () => globalThis.__channelsCheck;
    export async function pocketBaseFetch(path, init = {}) {
      db().pb.push({ path, method: init.method ?? "GET", body: init.body });
      const user = path.match(/^\\/api\\/collections\\/users\\/records\\/([^?]+)/);
      if (user) return { active_business: db().users[decodeURIComponent(user[1])] ?? "" };
      const business = path.match(/^\\/api\\/collections\\/businesses\\/records\\/([^?]+)/);
      if (business) {
        const owner = db().businesses[decodeURIComponent(business[1])];
        if (!owner) throw new PocketBaseRequestError("not found", 404);
        return { user: owner };
      }
      if (path.startsWith("/api/collections/google_connections/records?")) return { items: [] };
      if (path.startsWith("/api/collections/google_connections/records")) return { id: "conn00000000001", ...JSON.parse(init.body ?? "{}") };
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/workspace/repository": `
    export async function getBusiness(userId, id) { return globalThis.__channelsCheck.businesses[id] === userId ? { id } : null; }
    export async function createBusiness() { throw new Error("unexpected create"); }
    export async function listBusinesses() { return []; }
    export async function listOwnedBusinesses() { return []; }`,
  "@/lib/server/user-profile": `export const getCommercialProfile = async () => ({ serviceOffering: "", commercialSectors: "" });`,
  "@/lib/server/lead-suite": `export const getUserLead = async () => null;`,
  "@/lib/server/auth": `export const getCurrentUser = async () => null;`,
  "@/lib/integration-flash": `export const INTEGRATION_FLASH_COOKIE = "f", INTEGRATION_FLASH_MAX_AGE = 60; export const serializeIntegrationFlash = (v) => JSON.stringify(v);`,
  "next/server": `export class NextResponse { static json() { return new NextResponse(); } static redirect() { return new NextResponse(); } }`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const OWNER = "owner0000000001";
const OTHER = "other0000000001";
const BIZ_A = "bizA00000000001";
const BIZ_B = "bizB00000000001";
const FOREIGN = "bizX00000000001";
const state = globalThis.__channelsCheck = {
  users: { [OWNER]: BIZ_A, [OTHER]: FOREIGN },
  businesses: { [BIZ_A]: OWNER, [BIZ_B]: OWNER, [FOREIGN]: OTHER },
  pb: [],
};

process.env.WHATSAPP_WORKER_URL = "https://worker.test";
process.env.WHATSAPP_WORKER_SECRET = "s".repeat(32);
process.env.GOOGLE_CLIENT_SECRET = "selfcheck-secret";
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const workerCalls = [];
globalThis.fetch = async (url, init = {}) => {
  workerCalls.push({ url: new URL(url), method: init.method ?? "GET" });
  return new Response(JSON.stringify({ status: "connected", qr: null, phone: "5491100000000", sentThisMonth: 3, monthlyLimit: 500, queued: 1 }), { status: 200 });
};

const whatsapp = await import("./whatsapp.ts");
const { getBusinessOwnerId } = await import("./workspace/active.ts");
const google = await import("./google-connections.ts");
const { createState, verifyState } = await import("../../app/api/integrations/google/_shared.ts");

// 1. La clave de sesión WhatsApp es el negocio activo y el dueño viaja en cada llamada.
assert.equal(whatsapp.workerSessionPath(BIZ_A, OWNER, "/start"), `/sessions/${BIZ_A}/start?owner=${OWNER}`);
assert.throws(() => whatsapp.workerSessionPath("../etc", OWNER));
assert.throws(() => whatsapp.workerSessionPath(BIZ_A, "bad id"));
await whatsapp.getWhatsAppSession(OWNER);
await whatsapp.startWhatsAppSession(OWNER);
await whatsapp.enqueueWhatsApp(OWNER, [{ ref: "a".repeat(40), leadId: "lead00000000001", phone: "5491100000000", text: "hola" }]);
assert.deepEqual(workerCalls.map((c) => [c.method, c.url.pathname, c.url.searchParams.get("owner")]), [
  ["GET", `/sessions/${BIZ_A}`, OWNER],
  ["POST", `/sessions/${BIZ_A}/start`, OWNER],
  ["POST", `/sessions/${BIZ_A}/messages`, OWNER],
]);
// Cambiar de negocio activo cambia la sesión usada.
state.users[OWNER] = BIZ_B;
await whatsapp.getWhatsAppSession(OWNER);
assert.equal(workerCalls.at(-1).url.pathname, `/sessions/${BIZ_B}`);

// 2. Negocio ajeno: users.active_business apunta a un negocio de otro usuario → no hay sesión, el worker no se llama.
state.users[OWNER] = FOREIGN;
const before = workerCalls.length;
await assert.rejects(whatsapp.enqueueWhatsApp(OWNER, [{ ref: "b".repeat(40), leadId: "lead00000000001", phone: "5491100000000", text: "x" }]), whatsapp.WhatsAppNotConnectedError);
await assert.rejects(whatsapp.startWhatsAppSession(OWNER), whatsapp.WhatsAppNotConnectedError);
assert.equal(await whatsapp.isWhatsAppConnected(OWNER), false);
assert.equal((await whatsapp.getWhatsAppSession(OWNER)).status, "disconnected");
assert.equal(workerCalls.length, before);
// Gmail: guardar la conexión en un negocio ajeno se rechaza; sin negocio activo propio no hay conexión.
await assert.rejects(google.saveConnection(OWNER, { googleEmail: "a@b.co", googleSub: "1", scopes: "", accessToken: "t", refreshToken: "r", accessExpiresAt: new Date().toISOString() }, FOREIGN), /Business not found/);
assert.equal(await google.getConnection(OWNER), null);
assert.equal(await google.hasGmail(OWNER), false);
assert.ok(!state.pb.some((c) => c.path.startsWith("/api/collections/google_connections")), "foreign business never reaches google_connections");
// Negocio propio: la fila se guarda con ese negocio y se busca por usuario + negocio.
state.users[OWNER] = BIZ_A;
const saved = await google.saveConnection(OWNER, { googleEmail: "a@b.co", googleSub: "1", scopes: "openid", accessToken: "t", refreshToken: "r", accessExpiresAt: new Date().toISOString() }, BIZ_A);
assert.equal(saved.businessId, BIZ_A);
const lookup = state.pb.find((c) => c.path.startsWith("/api/collections/google_connections/records?"));
assert.equal(new URLSearchParams(lookup.path.split("?")[1]).get("filter"), `user = "${OWNER}" && business = "${BIZ_A}"`);

// 3. Callbacks del worker: negocio → dueño; negocio inexistente → "".
assert.equal(await getBusinessOwnerId(BIZ_B), OWNER);
assert.equal(await getBusinessOwnerId("zzzz00000000001"), "");
assert.equal(await getBusinessOwnerId("bad"), "");

// 4. El state firmado del OAuth lleva el negocio; alterarlo o quitarlo lo invalida.
const { state: signed, nonce } = createState(OWNER, BIZ_A, "/integraciones");
assert.equal(verifyState(signed, nonce, OWNER)?.b, BIZ_A);
assert.equal(verifyState(signed, nonce, OTHER), null);
const [payload, signature] = signed.split(".");
const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), b: FOREIGN })).toString("base64url");
assert.equal(verifyState(`${forged}.${signature}`, nonce, OWNER), null);
const { state: noBusiness, nonce: nonce2 } = createState(OWNER, "", "/integraciones");
assert.equal(verifyState(noBusiness, nonce2, OWNER), null);

console.log("channels-per-business selfcheck OK");
