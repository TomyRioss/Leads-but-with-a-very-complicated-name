// Run: node --experimental-strip-types lib/server/lead-suite-confirm.selfcheck.mjs
// confirmPendingChange real con el resto de los módulos falsos: el permiso "Omitir"/"Peligro" (auto) nunca salta la tarjeta
// en los kinds destructivos/masivos, con el tope absoluto de créditos ni con autoAllowed:false firmado en el token.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const errorClass = (name) => `export class ${name} extends Error {}`;
const stubs = {
  "server-only": "",
  "@/lib/server/lead-suite-agent": `export class StaleChangeError extends Error {}
    export const verifyPendingChange = (token) => JSON.parse(token);
    export const applyPendingChange = async (userId, payload) => { globalThis.__confirm.applied.push(payload.kind); return { kind: payload.kind, leadName: payload.leadName }; };`,
  "@/lib/server/leadtita-tools": `export const sendBusinessId = async () => undefined;
    export const withBatchReview = (payload) => payload; export const withGoogleEdits = (payload) => payload; export const withKeywordSubset = (payload) => payload;`,
  "@/lib/server/google-gmail": ["GmailNotConnectedError", "GmailQuotaError", "GmailValidationError"].map(errorClass).join("\n"),
  "@/lib/server/whatsapp": ["WhatsAppNotConnectedError", "WhatsAppUnavailableError"].map(errorClass).join("\n"),
  "@/lib/server/send-caps": `export class SendCapError extends Error { constructor(code) { super(code); this.code = code; } }`,
  "@/lib/server/credits": ["CreditOperationBusyError", "InsufficientCreditsError", "MemberCapExceededError"].map(errorClass).join("\n"),
  "@/lib/server/scheduled-messages": `export const parseSendAt = () => null; export const SCHEDULABLE_KINDS = new Set(["send_email"]);
    export class ScheduleError extends Error {} export const scheduleFromCard = async () => ({}); export const whatsAppMonthlyUsage = async () => null;`,
  "@/lib/server/teams/send-accounts": `export const canSendVia = async () => true; export const contextOfScope = () => ({});`,
  "@/lib/server/locale": `export const getTranslator = () => () => "generic";`,
  "@/lib/server/public-error": `export const uiError = (detail, fallback) => fallback;`,
  "@/lib/server/leadtita-drafts": `export const markLeadtitaDraftsSent = async () => undefined;`,
  "@/lib/server/teams/access": `export const scopeForBusiness = async () => null;`,
  "@/lib/server/teams/activity": `export const logTeamActivity = () => undefined;`,
  "@/lib/server/workspace/active": `export const resolveBusinessScope = async () => ({ userId: "u", businessId: "" });`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { confirmPendingChange } = await import("./lead-suite-confirm.ts");
globalThis.__confirm = { applied: [] };
const user = { id: "user00000000001", credits: 1000 };
const run = async (kind, { auto, extra, autoAllowed, credits = user.credits } = {}) => {
  globalThis.__confirm.applied.length = 0;
  const token = JSON.stringify({ kind, leadName: "Lead", leadId: "l", data: {}, ...(extra ? { extra } : {}), ...(autoAllowed === false ? { autoAllowed: false } : {}) });
  const outcome = await confirmPendingChange({ ...user, credits }, { token, ...(auto ? { auto } : {}) }, { locale: "es" });
  return { outcome, ran: globalThis.__confirm.applied.length === 1 };
};
const blocked = ({ outcome, ran }) => !ran && outcome.ok === false && outcome.status === 409 && outcome.code === "needs_confirmation";

// "Omitir": cada kind riesgoso exige tarjeta; un kind inocuo corre.
for (const kind of ["send_email", "send_email_batch", "send_whatsapp_batch", "delete_contact", "delete_message_model", "unsave_saved_leads", "update_commercial_profile", "filter_batch", "import_leads", "import_contacts", "topup_batch", "delete_leads"]) {
  assert.ok(blocked(await run(kind, { auto: "skip" })), `skip must ask for ${kind}`);
}
for (const kind of ["record_contact", "update_status", "add_note", "update_lead", "search_businesses"]) assert.ok((await run(kind, { auto: "skip" })).ran, `skip runs ${kind}`);
// Sin `auto` (clic de la persona en la tarjeta): siempre corre.
for (const kind of ["delete_contact", "import_leads", "filter_batch"]) assert.ok((await run(kind)).ran, `manual confirm runs ${kind}`);
// "Peligro" corre los kinds sueltos, salvo los lotes que siempre se revisan.
assert.ok((await run("delete_contact", { auto: "danger" })).ran);
assert.ok(blocked(await run("send_email_batch", { auto: "danger" })));

// Créditos en "Omitir": 30% del saldo y tope absoluto (100), aunque el 30% alcance.
assert.ok((await run("search_businesses", { auto: "skip", extra: { credits: 90 } })).ran, "90 credits of 1000 runs");
assert.ok(blocked(await run("search_businesses", { auto: "skip", extra: { credits: 101 } })), "above the absolute cap asks");
assert.ok(blocked(await run("search_businesses", { auto: "skip", extra: { credits: 40 }, credits: 100 })), "above 30% of the balance asks");
assert.ok((await run("search_businesses", { auto: "danger", extra: { credits: 300 } })).ran, "danger keeps no credit cap");

// autoAllowed:false firmado (turno con contenido no confiable): ni "Omitir" ni "Peligro" corren solos; el clic manual sí.
for (const auto of ["skip", "danger"]) {
  assert.ok(blocked(await run("record_contact", { auto, autoAllowed: false })), `tainted ${auto} must ask`);
  assert.ok(blocked(await run("update_status", { auto, autoAllowed: false })), `tainted ${auto} must ask (status)`);
}
assert.ok((await run("record_contact", { autoAllowed: false })).ran, "manual confirm of a tainted card runs");

console.log("lead-suite confirm selfcheck ok");
