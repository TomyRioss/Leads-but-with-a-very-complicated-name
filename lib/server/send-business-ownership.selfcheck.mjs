// Run: node --experimental-strip-types lib/server/send-business-ownership.selfcheck.mjs
// whatsapp.ts y google-gmail.ts reales con `businessId` explícito: se usa la sesión / conexión de ESE negocio (verificado
// como del usuario) y un negocio ajeno nunca cae al activo. PocketBase, el worker y Gmail son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path) {
      const s = globalThis.__ownCheck;
      const list = path.match(/^\\/api\\/collections\\/google_connections\\/records\\?(.*)$/);
      if (list) {
        const filter = new URLSearchParams(list[1]).get("filter");
        const business = filter.match(/business = "([^"]+)"/)[1];
        return { items: s.connections[business] ? [s.connections[business]] : [] };
      }
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/lead-suite": `export const getUserLead = async () => null;`,
  "@/lib/server/workspace/active": `export const getActiveBusinessId = async () => globalThis.__ownCheck.active;`,
  "@/lib/server/workspace/repository": `export const getBusiness = async (user, id) => (globalThis.__ownCheck.owners[id] === user ? { id } : null);
    export const listOwnedBusinesses = async () => [];`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

process.env.WHATSAPP_WORKER_URL = "http://worker.test";
process.env.WHATSAPP_WORKER_SECRET = "s".repeat(40);
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const USER = "user00000000001";
const OTHER = "user00000000002";
const BIZ_A = "bizA00000000001";
const BIZ_B = "bizB00000000001"; // activo
const FOREIGN = "bizX00000000001"; // de otro usuario
const { encryptToken } = await import("./google-connections.ts");
const { enqueueWhatsApp, getWhatsAppSession, getWhatsAppMessageStatuses, isWhatsAppConnected, WhatsAppNotConnectedError } = await import("./whatsapp.ts");
const { sendGmail, GmailNotConnectedError } = await import("./google-gmail.ts");

const connection = (business, token) => ({ id: `conn${business.slice(3, 4)}0000000001`, user: USER, business, scopes: "https://www.googleapis.com/auth/gmail.send", refresh_token_enc: encryptToken("refresh"), access_token_enc: encryptToken(token), access_expires_at: new Date(Date.now() + 3_600_000).toISOString().replace("T", " ") });
globalThis.__ownCheck = {
  active: BIZ_B,
  owners: { [BIZ_A]: USER, [BIZ_B]: USER, [FOREIGN]: OTHER },
  connections: { [BIZ_A]: connection(BIZ_A, "token-A"), [BIZ_B]: connection(BIZ_B, "token-B"), [FOREIGN]: { ...connection(FOREIGN, "token-X"), user: OTHER } },
};

const requests = [];
globalThis.fetch = async (url, init = {}) => {
  requests.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
  if (String(url).startsWith("https://gmail.googleapis.com")) return Response.json({ id: "m", threadId: "t" });
  return Response.json({ status: "connected", queued: [], duplicates: [], invalid: [], statuses: {}, qr: null, phone: null, sentThisMonth: 0, monthlyLimit: 0 });
};
const lastWorkerPath = () => new URL(requests.at(-1).url).pathname;

// WhatsApp: el negocio explícito manda; sin él, el activo (compatibilidad hacia atrás).
await enqueueWhatsApp(USER, [{ ref: "r", leadId: "l", phone: "1", text: "t" }], BIZ_A);
assert.equal(lastWorkerPath(), `/sessions/${BIZ_A}/messages`);
assert.equal(new URL(requests.at(-1).url).searchParams.get("owner"), USER);
await enqueueWhatsApp(USER, [{ ref: "r", leadId: "l", phone: "1", text: "t" }]);
assert.equal(lastWorkerPath(), `/sessions/${BIZ_B}/messages`);
await getWhatsAppMessageStatuses(USER, ["a".repeat(40)], BIZ_A);
assert.equal(lastWorkerPath(), `/sessions/${BIZ_A}/messages`);
assert.equal((await getWhatsAppSession(USER, BIZ_A)).status, "connected");
assert.equal(lastWorkerPath(), `/sessions/${BIZ_A}`);

// Un negocio ajeno (o inexistente) no cae al activo y nunca llega al worker.
const before = requests.length;
await assert.rejects(enqueueWhatsApp(USER, [{ ref: "r", leadId: "l", phone: "1", text: "t" }], FOREIGN), WhatsAppNotConnectedError);
await assert.rejects(enqueueWhatsApp(USER, [{ ref: "r", leadId: "l", phone: "1", text: "t" }], "bizZ00000000001"), WhatsAppNotConnectedError);
assert.equal((await getWhatsAppSession(USER, FOREIGN)).status, "disconnected");
assert.equal(await isWhatsAppConnected(USER, FOREIGN), false);
assert.equal(requests.length, before, "ninguna llamada al worker con un negocio ajeno");

// Gmail: el token y la conexión son los del negocio pedido.
const mail = { to: "a@b.co", subject: "s", text: "t" };
await sendGmail(USER, mail, BIZ_A);
assert.equal(requests.at(-1).auth, "Bearer token-A");
await sendGmail(USER, mail);
assert.equal(requests.at(-1).auth, "Bearer token-B", "sin negocio: el activo, como antes");
const sentBefore = requests.length;
await assert.rejects(sendGmail(USER, mail, FOREIGN), GmailNotConnectedError);
assert.equal(requests.length, sentBefore, "un negocio ajeno no envía por Gmail ni cae al activo");

console.log("send-business-ownership selfcheck ok");
