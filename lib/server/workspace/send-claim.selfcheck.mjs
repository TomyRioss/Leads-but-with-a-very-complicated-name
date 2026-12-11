// Run: node --experimental-strip-types lib/server/workspace/send-claim.selfcheck.mjs
// sendProposal con claim en la base (no solo un Set en memoria): dos instancias no mandan dos Gmail, un fallo al marcar "sent" no reabre
// el reenvío, un fallo previo al envío libera el claim, y listBusinesses solo traga 404 de membresías. PocketBase y Gmail son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const unexpected = (name) => `export const ${name} = () => { throw new Error("unexpected ${name}"); };`;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const s = globalThis.__claim;
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(init.body) : undefined;
      const [base, query = ""] = path.split("?");
      const list = base.match(/^\\/api\\/collections\\/(businesses|proposals)\\/records$/);
      if (list) {
        const filter = new URLSearchParams(query).get("filter") ?? "";
        const match = filter.match(/^user = "([^"]+)"(?: && id = "([^"]+)")?$/);
        if (!match) throw new Error("unexpected filter " + filter);
        const rows = Object.values(s[list[1]]).filter((row) => row.user === match[1] && (!match[2] || row.id === match[2]));
        return { items: rows.map((row) => ({ ...row })) };
      }
      const one = base.match(/^\\/api\\/collections\\/(proposals)\\/records\\/([^/]+)$/);
      if (one) {
        const row = s[one[1]][one[2]];
        if (!row) throw new PocketBaseRequestError("not found", 404);
        if (method === "PATCH") {
          if (s.failSentPatch && body.status === "sent") throw new PocketBaseRequestError("down", 503);
          Object.assign(row, body);
        }
        return { ...row };
      }
      throw new Error("unexpected pocketbase call " + method + " " + path);
    }`,
  "@/lib/server/teams/access": `
    import { PocketBaseRequestError } from "@/lib/server/pocketbase";
    export const resolveAccess = async (user, business) => (globalThis.__claim.businesses[business]?.user === user ? { role: "owner" } : null);
    export const requirePermission = async () => true;
    export const isId = (value) => typeof value === "string" && /^[a-zA-Z0-9]{1,30}$/.test(value);
    export const ensureOwnerMembership = async () => undefined;
    export const scopeForBusiness = async (user) => user;
    export const listMemberships = async () => {
      const status = globalThis.__claim.membershipsStatus;
      if (status) throw new PocketBaseRequestError("memberships " + status, status);
      return [];
    };`,
  "@/lib/server/business-scope": `export const withScope = async (owner, fn) => fn({ lead: "true" });`,
  "@/lib/server/workspace/active": `export const activateLatestBusiness = async () => ""; export const getActiveBusinessId = async () => "";`,
  "@/lib/server/business-search": unexpected("runBusinessSearch"),
  "@/lib/server/google-connections": `export const hasGmail = async () => { const s = globalThis.__claim; if (s.hasGmailThrows) throw new Error("boom"); return true; }; export const hasPersonalGmail = async () => false;`,
  "@/lib/server/send-caps": `export class SendCapError extends Error { constructor(code) { super(code); this.code = code; } } export const reserveSend = async (_ctx, n) => ({ granted: n, code: null, settle: async () => undefined }); export const peekSendCaps = async () => ({ caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 0 } });`,
  "@/lib/server/google-gmail": `
    export class GmailNotConnectedError extends Error {} export class GmailQuotaError extends Error {}
    export const isValidEmail = (value) => /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(value);
    export async function sendGmail(userId, mail) {
      const s = globalThis.__claim;
      s.sent.push(mail.to);
      await s.gate;
      if (s.gmailFails) throw new Error("smtp down");
    }`,
  "@/lib/server/gmail-daily-usage": `export const reserveGmailDailyUsage = async () => ({ granted: 1, settle: async () => undefined });`,
  "@/lib/server/lead-suite": `export const recordLeadContact = async () => undefined;`,
  "@/lib/server/scheduled-messages": unexpected("whatsAppMonthlyUsage"),
  // Varios números: sin la migración el resolvedor cae a la regla anterior ("legacy").
  "@/lib/server/whatsapp-numbers": `export const pickSendNumber = async () => "legacy";`,
  "@/lib/server/whatsapp": `${unexpected("enqueueWhatsApp")} ${unexpected("getLeadWhatsApp")} ${unexpected("getWhatsAppMessageStatus")} ${unexpected("isWhatsAppConnected")} ${unexpected("whatsAppDigits")} ${unexpected("stopBusinessWhatsAppSession")} export const isWhatsAppConfigured = () => false; export class WhatsAppNotConnectedError extends Error {}`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const USER = "user00000000001";
const BIZ = "biz000000000001";
const PROP = "prop00000000001";
const proposalRow = (extra = {}) => ({ id: PROP, user: USER, business: BIZ, campaign: "", channel: "gmail", to: "lead@example.com", subject: "Hola", body: "Cuerpo", status: "draft", error: "", ...extra });
const state = globalThis.__claim = { businesses: { [BIZ]: { id: BIZ, user: USER, active: true, name: "Acme", created: "2026-11-01 00:00:00.000Z" } }, proposals: {}, sent: [], gate: Promise.resolve(), gmailFails: false, failSentPatch: false, hasGmailThrows: false, membershipsStatus: 0 };
const reset = (row = proposalRow()) => { state.proposals = { [PROP]: row }; state.sent = []; state.gate = Promise.resolve(); state.gmailFails = false; state.failSentPatch = false; state.hasGmailThrows = false; };

// Dos "instancias": mismo repositorio / base, cada una con su propio Set en memoria.
const a = await import("./service.ts?instance=a");
const b = await import("./service.ts?instance=b");
const quiet = console.error; console.error = () => undefined;

// 1. Envío normal: un Gmail, sent + sent_at, marcador limpio.
reset();
const ok = await a.sendProposal(USER, PROP);
assert.equal(ok.ok, true);
assert.equal(state.sent.length, 1);
assert.equal(state.proposals[PROP].status, "sent");
assert.equal(state.proposals[PROP].error, "");
assert.ok(state.proposals[PROP].sent_at);
assert.deepEqual(await b.sendProposal(USER, PROP), { ok: false, status: 409, code: "already_sent" });
assert.equal(state.sent.length, 1);

// 2. Dos instancias a la vez: un solo Gmail, la otra recibe 409.
reset();
let release; state.gate = new Promise((resolve) => { release = resolve; });
const both = Promise.all([a.sendProposal(USER, PROP), b.sendProposal(USER, PROP)]);
await new Promise((resolve) => setTimeout(resolve, 20));
release();
const results = await both;
assert.equal(state.sent.length, 1, "un solo Gmail entre dos instancias");
assert.equal(results.filter((r) => r.ok).length, 1);
assert.deepEqual(results.find((r) => !r.ok), { ok: false, status: 409, code: "already_sent" });
assert.equal(state.proposals[PROP].status, "sent");

// 2b. Segunda instancia llega con el envío de la primera en curso (claim vivo en la base): 409 sin enviar.
reset();
state.gate = new Promise((resolve) => { release = resolve; });
const first = a.sendProposal(USER, PROP);
await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(state.proposals[PROP].error, /^sending:\d+:[0-9a-f]{12}$/);
assert.deepEqual(await b.sendProposal(USER, PROP), { ok: false, status: 409, code: "already_sent" });
release();
assert.equal((await first).ok, true);
assert.equal(state.sent.length, 1);

// 3. Gmail ok pero falla el PATCH "sent": responde enviado y el reenvío queda bloqueado por el claim (sin segundo Gmail).
reset();
state.failSentPatch = true;
const unsaved = await a.sendProposal(USER, PROP);
assert.equal(unsaved.ok, true);
assert.equal(unsaved.value.status, "sent");
assert.equal(state.sent.length, 1);
state.failSentPatch = false;
assert.deepEqual(await b.sendProposal(USER, PROP), { ok: false, status: 409, code: "already_sent" });
assert.deepEqual(await a.sendProposal(USER, PROP), { ok: false, status: 409, code: "already_sent" });
assert.equal(state.sent.length, 1);

// 4. Fallo de Gmail: failed + código, el claim se pisa y se puede reintentar.
reset();
state.gmailFails = true;
assert.deepEqual(await a.sendProposal(USER, PROP), { ok: false, status: 502, code: "send_failed" });
assert.equal(state.proposals[PROP].status, "failed");
assert.equal(state.proposals[PROP].error, "send_failed");
state.gmailFails = false;
assert.equal((await b.sendProposal(USER, PROP)).ok, true);
assert.equal(state.sent.length, 2);
assert.equal(state.proposals[PROP].status, "sent");

// 5. Excepción antes de enviar: el claim se libera (error restaurado) y se puede reintentar.
reset(proposalRow({ status: "failed", error: "send_failed" }));
state.hasGmailThrows = true;
await assert.rejects(() => a.sendProposal(USER, PROP), /boom/);
assert.equal(state.sent.length, 0);
assert.equal(state.proposals[PROP].error, "send_failed");
state.hasGmailThrows = false;
assert.equal((await a.sendProposal(USER, PROP)).ok, true);
assert.equal(state.sent.length, 1);

// 6. Claim vencido (proceso caído hace horas) no bloquea; uno reciente sí.
reset(proposalRow({ error: `sending:${Date.now() - 2 * 3_600_000}:abcdef012345` }));
assert.equal((await a.sendProposal(USER, PROP)).ok, true);
assert.equal(state.sent.length, 1);
reset(proposalRow({ error: `sending:${Date.now() - 60_000}:abcdef012345` }));
assert.deepEqual(await a.sendProposal(USER, PROP), { ok: false, status: 409, code: "already_sent" });
assert.equal(state.sent.length, 0);

// 7. Ajena o inexistente: 404 sin tocar nada.
reset();
assert.deepEqual(await a.sendProposal("other0000000001", PROP), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await a.sendProposal(USER, "zzzz00000000001"), { ok: false, status: 404, code: "not_found" });
assert.equal(state.sent.length, 0);

// 8. listBusinesses: un 5xx de membresías falla la lectura (no devuelve [] que crearía un negocio fantasma); un 404 sí es "sin membresías".
const { listBusinesses } = await import("./repository.ts");
state.membershipsStatus = 503;
await assert.rejects(() => listBusinesses(USER), (error) => error.status === 503);
state.membershipsStatus = 500;
await assert.rejects(() => listBusinesses(USER), (error) => error.status === 500);
state.membershipsStatus = 404;
assert.deepEqual((await listBusinesses(USER)).map((business) => business.id), [BIZ]);
state.membershipsStatus = 0;
assert.deepEqual((await listBusinesses(USER)).map((business) => business.id), [BIZ]);

console.error = quiet;
console.log("send-claim selfcheck OK");
