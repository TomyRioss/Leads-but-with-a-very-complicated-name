// Run: node --experimental-strip-types lib/server/send-per-business.selfcheck.mjs
// Envíos por negocio: dispatchDue manda por el negocio de cada mensaje programado y el cron de actualización
// automática consulta la sesión de WhatsApp de cada negocio, nunca la del activo. PocketBase, Gmail y el worker son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const s = globalThis.__sendCheck;
      const method = init.method ?? "GET";
      s.pb.push({ path, method, body: init.body });
      if (path.startsWith("/api/collections/scheduled_messages/records?")) {
        return { items: decodeURIComponent(path.replace(/\\+/g, " ")).includes('status = "sending"') ? [] : s.due };
      }
      const patch = path.match(/^\\/api\\/collections\\/scheduled_messages\\/records\\/([^?]+)/);
      if (patch && method === "GET") return s.due.find((r) => r.id === patch[1]) ?? null;
      if (patch && method === "PATCH") { s.patches.push({ id: patch[1], ...JSON.parse(init.body) }); return {}; }
      if (path.startsWith("/api/collections/business_members/records?")) return { items: [{ id: "mem000000000001", role: "seller", gmail_account: "business", whatsapp_account: "business" }] };
      if (path.startsWith("/api/collections/businesses/records/")) return { sellers_use_gmail: true, sellers_use_whatsapp: true };
      if (path.startsWith("/api/collections/users/records?")) return { items: [{ id: s.user }], totalPages: 1 };
      if (path.startsWith("/api/collections/lead_contacts/records?")) return { items: s.contacts, totalPages: 1 };
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/google-gmail": `
    export class GmailNotConnectedError extends Error {}
    export const isValidEmail = () => true;
    export async function sendGmail(user, input, business) { globalThis.__sendCheck.gmail.push({ user, to: input.to, business }); return { id: "m", threadId: "t" }; }`,
  "@/lib/server/google-connections": `export const hasGmail = async () => true; export const hasPersonalGmail = async () => false;`,
  "@/lib/server/send-caps": `
    export class SendCapError extends Error { constructor(code) { super(code); this.code = code; } }
    export const reserveSend = async (ctx, n) => { const s = globalThis.__sendCheck; s.reserved.push({ channel: ctx.channel, actor: ctx.actorId, owner: ctx.ownerId, business: ctx.businessId }); return s.cap ? { granted: 0, code: s.cap, settle: async () => {} } : { granted: n, code: null, settle: async (done) => { s.settled.push(done); } }; };
    export const peekSendCaps = async () => ({ caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 0 } });`,
  "@/lib/server/gmail-daily-usage": `export const reserveGmailDailyUsage = async () => ({ granted: true, settle: async () => {} });`,
  "@/lib/server/usage-limits": `export const getPlanLimits = async () => ({ whatsappMonthly: 100, scheduledMonthly: 100, hasPlan: true });`,
  "@/lib/server/lead-suite": `
    export const getLeadPainBrief = async () => null; export const getUserLead = async () => null;
    export const recordLeadContact = async (user, input, opts = {}) => { globalThis.__sendCheck.recorded.push({ user, to: input.message, business: opts.businessId }); return { id: "c" }; };`,
  "@/lib/server/workspace/active": `export const getActiveBusinessId = async () => globalThis.__sendCheck.active;`,
  // Varios números: sin la migración el resolvedor cae a la regla anterior ("legacy").
  "@/lib/server/whatsapp-numbers": `export const pickSendNumber = async () => "legacy";`,
  "@/lib/server/whatsapp": `
    export class WhatsAppNotConnectedError extends Error {}
    export const WHATSAPP_TEXT_MAX = 1500;
    export const getLeadWhatsApp = async () => ""; export const isWhatsAppConnected = async () => true; export const getWhatsAppSession = async () => ({ sentThisMonth: 0, queued: 0 });
    export const getWhatsAppMessageStatus = async () => ({ status: "queued" });
    export async function enqueueWhatsApp(user, items, business) { globalThis.__sendCheck.wa.push({ user, ref: items[0].ref, business }); return { queued: [items[0].ref], duplicates: [], invalid: [], etaSeconds: 0 }; }`,
  "@/lib/server/whatsapp-contact-sync": `export async function syncWhatsAppContacts(user, items, business) { globalThis.__sendCheck.syncs.push({ user, leads: items.map((i) => i.leadId), business }); return { status: 200, body: {} }; }`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const USER = "user0000000001";
const BIZ_A = "bizA00000000001";
const BIZ_B = "bizB00000000001";
const ACTIVE = "bizC00000000001"; // el negocio activo del momento: nunca debe usarse cuando el registro tiene el suyo
const state = (patch = {}) => (globalThis.__sendCheck = { user: USER, active: ACTIVE, pb: [], patches: [], gmail: [], wa: [], recorded: [], syncs: [], reserved: [], settled: [], cap: "", due: [], contacts: [], ...patch });
const iso = () => new Date(Date.now() - 1000).toISOString().replace("T", " ");
const row = (id, extra) => ({ id, user: USER, channel: "email", lead_id: "lead0000000001", recipient: `${id}@x.com`, subject: "s", body: "b", send_at: iso(), status: "scheduled", ...extra });

const { dispatchDue } = await import("./scheduled-messages.ts");
const { runContactsAutoUpdate } = await import("./contacts-auto-update.ts");

// ---- Mensajes programados ----
state({ due: [
  row("rowEmailA000001", { business: BIZ_A }),
  row("rowEmailA000002", { business: BIZ_A }), // mismo Gmail que el anterior: se difiere al próximo minuto
  row("rowEmailB000001", { business: BIZ_B }), // otro negocio = otro Gmail: sale en el mismo tick
  row("rowEmailOld0001", {}), // dato viejo sin negocio: comportamiento actual (negocio activo)
  row("rowWaA000000001", { business: BIZ_A, channel: "whatsapp", recipient: "5491155550000", subject: "" }),
  row("rowWaOld0000001", { channel: "whatsapp", recipient: "5491155550001", subject: "" }),
] });
const counts = await dispatchDue(Date.now() + 60_000);
const sent = globalThis.__sendCheck;
assert.deepEqual(sent.gmail.map((g) => [g.to, g.business]), [
  ["rowEmailA000001@x.com", BIZ_A],
  ["rowEmailB000001@x.com", BIZ_B],
  ["rowEmailOld0001@x.com", undefined],
], "cada email sale por el negocio de su registro; sin negocio → undefined (activo, como antes)");
assert.equal(counts.deferred, 1);
assert.deepEqual(sent.recorded.map((r) => r.business), [BIZ_A, BIZ_B, undefined], "el contacto registrado lleva el negocio del envío (respaldo si el lote del lead no tiene)");
assert.deepEqual(sent.wa.map((w) => w.business), [BIZ_A, undefined]);
assert.ok([...sent.gmail, ...sent.wa].every((send) => send.business !== ACTIVE), "ningún envío usa el negocio activo explícitamente");
assert.ok(sent.pb.every((call) => !/business/.test(decodeURIComponent(call.path))), "los filtros de PocketBase no referencian business (la migración puede faltar)");

// ---- Topes del dueño al despachar: un programado que cae otro día se vuelve a validar ----
state({ cap: "send_cap_whatsapp_seller_daily", due: [
  row("rowCapWa0000001", { business: BIZ_A, channel: "whatsapp", recipient: "5491155550000", subject: "", sender: "seller000000001" }),
  row("rowCapEm0000001", { business: BIZ_A, channel: "email", sender: "seller000000001" }),
] });
const capped = await dispatchDue(Date.now() + 60_000);
const capState = globalThis.__sendCheck;
assert.equal(capped.failed, 2, "los dos quedan fallidos, no enviados");
assert.deepEqual(capState.wa.length + capState.gmail.length, 0, "no sale nada por encima del tope");
assert.deepEqual(capState.patches.filter((p) => p.status === "failed").map((p) => [p.id, p.error]), [["rowCapWa0000001", "send_cap_whatsapp_seller_daily"], ["rowCapEm0000001", "send_cap_whatsapp_seller_daily"]], "la fila guarda el código del tope que se alcanzó");
assert.deepEqual(capState.reserved.map((r) => [r.channel, r.actor, r.owner, r.business]), [["whatsapp", "seller000000001", USER, BIZ_A], ["email", "seller000000001", USER, BIZ_A]], "valida con quien programó (el vendedor), no con el dueño");
state({ due: [row("rowOkWa00000001", { business: BIZ_A, channel: "whatsapp", recipient: "5491155550000", subject: "" })] });
await dispatchDue(Date.now() + 60_000);
assert.deepEqual(globalThis.__sendCheck.settled, [1], "encolado: se queda con 1 envío reservado");
assert.equal(globalThis.__sendCheck.reserved[0].actor, USER, "sin vendedor: el dueño");

// ---- Actualización automática ----
const contact = (id, business) => ({ lead: id, message: "hola", whatsapp_ref: "a".repeat(40), ...(business === undefined ? {} : { business }) });
const viaBatch = (id, business, own) => ({ ...contact(id, own), whatsapp_ref: id.length.toString(16).padStart(40, "b"), expand: { lead: { expand: { batch: { business } } } } });
state({ contacts: [
  contact("leadA0000000001", BIZ_A), // business propio del contacto
  viaBatch("leadB0000000001", BIZ_B, ""), // sin business: el del lote de su lead
  { ...viaBatch("leadB0000000002", BIZ_B), whatsapp_ref: "c".repeat(40) },
  { ...contact("leadOld00000001"), whatsapp_ref: "d".repeat(40) }, // dato viejo: negocio activo
] });
const result = await runContactsAutoUpdate(Date.now(), Date.now() + 60_000);
assert.deepEqual(result, { processed: 1, synced: 1, skipped: 0, failed: 0, stoppedEarly: false });
assert.deepEqual(globalThis.__sendCheck.syncs.map((s) => [s.business, s.leads.length]), [[BIZ_A, 1], [BIZ_B, 2], [undefined, 1]], "una consulta de sesión por negocio, con sus propios contactos");
const listCalls = globalThis.__sendCheck.pb.filter((call) => call.path.startsWith("/api/collections/lead_contacts/records?"));
assert.equal(listCalls.length, 1, "una sola consulta de contactos por usuario (sin N+1)");
assert.ok(decodeURIComponent(listCalls[0].path).includes("expand=lead.batch"));

console.log("send-per-business selfcheck ok");
