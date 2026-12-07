// Run: node --experimental-strip-types lib/server/send-caps-schedule.selfcheck.mjs
// Programar valida los topes del dueño para ese vendedor (diario y mensual del canal): lo ya enviado en el periodo del envío, más lo programado
// pendiente de ese periodo, más lo nuevo, no puede pasar el tope. El dueño no tiene topes por vendedor. PocketBase y el resto de los módulos son falsos.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const s = globalThis.__sched;
      const method = init.method ?? "GET";
      if (path.startsWith("/api/collections/scheduled_messages/records?")) {
        const filter = decodeURIComponent(path.replace(/\\+/g, " "));
        if (filter.includes("sender =")) { s.pendingFilters.push(filter); return { totalItems: s.pending, items: [] }; }
        return { totalItems: 0, items: [] };
      }
      if (path.startsWith("/api/collections/scheduled_messages/records") && method === "POST") { s.created.push(JSON.parse(init.body)); return { id: "row" }; }
      if (path.startsWith("/api/collections/leads/records?")) return { items: [] };
      if (path.startsWith("/api/collections/users/records/")) return { role: "user" };
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/lead-suite": "export const getLeadPainBrief = async () => null; export const getUserLead = async () => null; export const recordLeadContact = async () => ({});",
  "@/lib/server/google-gmail": "export class GmailNotConnectedError extends Error {} export const isValidEmail = () => true; export const sendGmail = async () => ({});",
  "@/lib/server/teams/send-accounts": "export const accountTag = () => ({}); export const canSendVia = async () => true; export const ownWhatsApp = () => false; export const resolveSendAccount = async () => null;",
  "@/lib/server/send-caps": `
    export const reserveSend = async (_ctx, n) => ({ granted: n, code: null, settle: async () => {} });
    export const peekSendCaps = async (ctx) => { globalThis.__sched.peeks.push(ctx.actorId); return { caps: globalThis.__sched.caps, usage: globalThis.__sched.usage }; };`,
  "@/lib/server/gmail-daily-usage": "export const reserveGmailDailyUsage = async () => ({ granted: 1, settle: async () => {} });",
  "@/lib/server/whatsapp": `export class WhatsAppNotConnectedError extends Error {} export const WHATSAPP_TEXT_MAX = 1500; export const getLeadWhatsApp = async () => ""; export const enqueueWhatsApp = async () => ({}); export const getWhatsAppMessageStatus = async () => ({}); export const getWhatsAppSession = async () => ({ sentThisMonth: 0, queued: 0 });`,
  "@/lib/server/usage-limits": "export const getPlanLimits = async () => ({ whatsappMonthly: 100, scheduledMonthly: 100, hasPlan: true });",
  "@/lib/server/workspace/active": "export const getActiveBusinessId = async () => 'bizA00000000001';",
  "@/lib/server/teams/activity": "export const logTeamActivity = () => undefined;",
  "@/lib/server/followups": "export const followupBlock = async () => null;",
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { scheduleFromCard, ScheduleError } = await import("./scheduled-messages.ts");
const OWNER = "owner0000000001";
const SELLER = "seller000000001";
const row = (i) => ({ leadId: `lead${String(i).padStart(11, "0")}`, leadName: `Lead ${i}`, phone: `54911555500${i}0`, text: "hola" });
const card = (n) => ({ kind: "send_whatsapp_batch", iat: Date.now(), leadId: "", leadName: "", data: {}, rows: Array.from({ length: n }, (_, i) => row(i + 1)) });
const setup = (patch) => (globalThis.__sched = { caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 0 }, pending: 0, pendingFilters: [], created: [], peeks: [], ...patch });
const inSeconds = (s) => new Date(Date.now() + s * 1000).toISOString();
const fails = (promise, code) => assert.rejects(promise, (error) => error instanceof ScheduleError && error.code === code, code);

// Diario, para hoy: lo enviado hoy + lo pendiente de hoy + lo nuevo <= tope.
setup({ caps: { accountDaily: 0, sellerDaily: 5, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 3, sellerMonth: 3 }, pending: 1 });
assert.deepEqual(await scheduleFromCard(OWNER, card(1), inSeconds(60), { sender: SELLER, businessId: "bizA00000000001" }), { scheduled: 1, replayed: 0 }, "3 + 1 + 1 = 5 entra");
await fails(scheduleFromCard(OWNER, card(2), inSeconds(60), { sender: SELLER, businessId: "bizA00000000001" }), "send_cap_whatsapp_seller_daily");
assert.equal(globalThis.__sched.created.length, 1, "lo que no entra no se programa");
assert.ok(globalThis.__sched.pendingFilters.every((f) => f.includes(`sender = "${SELLER}"`) && f.includes('channel = "whatsapp"') && f.includes('status = "scheduled"')), "cuenta lo pendiente de ese vendedor y canal");

// Mensual, para este mes.
setup({ caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 10 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 8 }, pending: 1 });
assert.equal((await scheduleFromCard(OWNER, card(1), inSeconds(60), { sender: SELLER })).scheduled, 1);
await fails(scheduleFromCard(OWNER, card(2), inSeconds(60), { sender: SELLER }), "send_cap_whatsapp_seller_monthly");

// Para otro día / otro mes lo ya enviado de hoy no cuenta: solo lo pendiente de ese periodo.
setup({ caps: { accountDaily: 0, sellerDaily: 5, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 5, sellerMonth: 5 }, pending: 3 });
assert.equal((await scheduleFromCard(OWNER, card(2), inSeconds(3 * 86_400), { sender: SELLER })).scheduled, 2, "dentro de 3 días hoy ya no cuenta: 3 pendientes + 2 = 5");
await fails(scheduleFromCard(OWNER, card(3), inSeconds(3 * 86_400), { sender: SELLER }), "send_cap_whatsapp_seller_daily");
setup({ caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 4 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 4 }, pending: 0 });
assert.equal((await scheduleFromCard(OWNER, card(4), inSeconds(45 * 86_400), { sender: SELLER })).scheduled, 4, "el mes que viene el mensual empieza de cero");
await fails(scheduleFromCard(OWNER, card(5), inSeconds(45 * 86_400), { sender: SELLER }), "send_cap_whatsapp_seller_monthly");

// Sin topes de vendedor: no se valida nada. El dueño (sin vendedor) tampoco tiene topes por vendedor.
setup({ pending: 999 });
assert.equal((await scheduleFromCard(OWNER, card(3), inSeconds(60), { sender: SELLER })).scheduled, 3);
setup({ caps: { accountDaily: 0, sellerDaily: 1, sellerMonthly: 1 }, pending: 999 });
assert.equal((await scheduleFromCard(OWNER, card(3), inSeconds(60), { sender: OWNER })).scheduled, 3);
assert.deepEqual(globalThis.__sched.peeks, [], "el dueño ni consulta topes de vendedor");
assert.equal((await scheduleFromCard(OWNER, card(2), inSeconds(60))).scheduled, 2, "sin sender = dueño");

console.log("send-caps-schedule selfcheck ok");
