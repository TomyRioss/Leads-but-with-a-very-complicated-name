// Run: node lib/server/workspace/business-admin.selfcheck.mjs
// Mis negocios: Administrar / Eliminar. Validación del PATCH, propiedad en editar/borrar, negocio activo tras borrar y borrado lógico (active = false, nada se elimina).
// PocketBase es falso (en memoria): nada sale de este proceso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const unexpected = (name) => `export const ${name} = () => { throw new Error("unexpected ${name}"); };`;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    const db = () => globalThis.__businessAdmin;
    // Migración 1796300000 sin aplicar: la colección no tiene la columna active, nunca se devuelve.
    const out = (row) => { if (db().noActiveColumn) delete row.active; return row; };
    const RECORDS = "/api/collections/businesses/records";
    export async function pocketBaseFetch(path, init = {}) {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(init.body) : undefined;
      db().calls.push({ path, method, body });
      const [base, query = ""] = path.split("?");
      const user = base.match(/^\\/api\\/collections\\/users\\/records\\/([^/]+)$/);
      if (user) {
        const id = decodeURIComponent(user[1]);
        if (method === "PATCH") db().users[id] = body.active_business;
        return { active_business: db().users[id] ?? "" };
      }
      if (base === RECORDS && method === "GET") {
        const filter = new URLSearchParams(query).get("filter") ?? "";
        const match = filter.match(/^user = "([^"]+)"(?: && id = "([^"]+)")?$/);
        if (!match) throw new Error("unexpected filter " + filter);
        const rows = Object.values(db().businesses).filter((row) => row.user === match[1] && (!match[2] || row.id === match[2]));
        rows.sort((a, b) => b.created.localeCompare(a.created));
        return { items: rows.map((row) => out({ ...row })) };
      }
      if (base === "/api/collections/business_members/records") return { items: [] };
      const record = base.startsWith(RECORDS + "/") ? decodeURIComponent(base.slice(RECORDS.length + 1)) : "";
      if (record) {
        const row = db().businesses[record];
        if (!row) throw new PocketBaseRequestError("not found", 404);
        if (method === "PATCH") {
          const saved = out({ ...Object.assign(row, db().noActiveColumn ? { ...body, active: undefined } : body) });
          // Borrado concurrente: otro negocio propio se desactiva justo después de este PATCH (antes del re-conteo).
          if (body.active === false && db().raceWith) { db().businesses[db().raceWith].active = false; db().raceWith = ""; }
          return saved;
        }
        if (method === "DELETE") {
          delete db().businesses[record];
          // active_business es relación opcional sin cascada: PocketBase la vacía al borrar el negocio.
          for (const [id, active] of Object.entries(db().users)) if (active === record) db().users[id] = "";
          return null;
        }
        return out({ ...row });
      }
      throw new Error("unexpected pocketbase call " + method + " " + path);
    }`,
  "@/lib/server/user-profile": `export const getCommercialProfile = async () => ({ serviceOffering: "", commercialSectors: "" });`,
  "@/lib/workspace/business-prompt": `export const profileFromBusiness = (business, saved) => saved;`,
  "@/lib/server/business-search": unexpected("runBusinessSearch"),
  "@/lib/server/google-connections": `${unexpected("hasGmail")} ${unexpected("hasPersonalGmail")}`,
  "@/lib/server/send-caps": `export class SendCapError extends Error { constructor(code) { super(code); this.code = code; } } export const reserveSend = async (_ctx, n) => ({ granted: n, code: null, settle: async () => undefined }); export const peekSendCaps = async () => ({ caps: { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 }, usage: { accountToday: 0, sellerToday: 0, sellerMonth: 0 } });`,
  "@/lib/server/google-gmail": `${unexpected("sendGmail")} export class GmailNotConnectedError extends Error {} export class GmailQuotaError extends Error {} export const isValidEmail = () => false;`,
  "@/lib/server/gmail-daily-usage": unexpected("reserveGmailDailyUsage"),
  "@/lib/server/lead-suite": unexpected("recordLeadContact"),
  "@/lib/server/scheduled-messages": unexpected("whatsAppMonthlyUsage"),
  // Varios números: sin la migración el resolvedor cae a la regla anterior ("legacy").
  "@/lib/server/whatsapp-numbers": `export const pickSendNumber = async () => "legacy";`,
  "@/lib/server/whatsapp": `${unexpected("enqueueWhatsApp")} ${unexpected("getLeadWhatsApp")} ${unexpected("getWhatsAppMessageStatus")} ${unexpected("isWhatsAppConnected")} ${unexpected("whatsAppDigits")} export class WhatsAppNotConnectedError extends Error {}
    export const isWhatsAppConfigured = () => globalThis.__businessAdmin.whatsapp.configured;
    export async function stopBusinessWhatsAppSession(businessId, ownerId) {
      const s = globalThis.__businessAdmin;
      s.calls.push({ method: "STOP_WHATSAPP", path: businessId, body: ownerId });
      if (s.whatsapp.fail) throw new Error("worker down");
      return { status: "disconnected" };
    }`,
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
const OLD = "bizOld000000001";
const MID = "bizMid000000001";
const NEW = "bizNew000000001";
const FOREIGN = "bizFor000000001";
const row = (id, user, created) => ({ id, user, created, active: true, name: id, domain: "", summary: "", location: "", country: "", headline: "" });
const state = globalThis.__businessAdmin = { users: {}, businesses: {}, calls: [], noActiveColumn: false, raceWith: "", whatsapp: { configured: true, fail: false } };
const reset = (users, rows) => {
  state.users = { ...users };
  state.businesses = Object.fromEntries(rows.map((r) => [r.id, r]));
  state.calls = [];
};
const sent = (method, collection) => state.calls.filter((c) => c.method === method && c.path.startsWith(`/api/collections/${collection}/records`));

const { parseBusinessEdit, editBusiness, deleteBusiness } = await import("./service.ts");

// 1. parseBusinessEdit: recorta, limita, descarta vacíos y rechaza tipos incorrectos.
const valid = { name: "  Acme  ", domain: " acme.com ", summary: "s", location: "AR", headline: "h", valueProps: [" a ", "", "  ", "b"], buyerSearches: ["x"] };
assert.deepEqual(parseBusinessEdit(valid), { name: "Acme", domain: "acme.com", summary: "s", location: "AR", headline: "h", value_props: ["a", "b"], buyer_searches: ["x"] });
assert.deepEqual(parseBusinessEdit({ name: "Solo" }), { name: "Solo", domain: "", summary: "", location: "", headline: "", value_props: [], buyer_searches: [] });
const long = parseBusinessEdit({ name: "n".repeat(500), domain: "d".repeat(500), summary: "s".repeat(5000), location: "l".repeat(500), headline: "h".repeat(500), valueProps: Array(30).fill("v".repeat(400)), buyerSearches: Array(25).fill("q") });
assert.equal(long.name.length, 200);
assert.equal(long.domain.length, 255);
assert.equal(long.summary.length, 2000);
assert.equal(long.location.length, 200);
assert.equal(long.headline.length, 300);
assert.equal(long.value_props.length, 20);
assert.ok(long.value_props.every((item) => item.length === 300));
assert.equal(long.buyer_searches.length, 20);
// Empties se descartan antes de tomar 20.
assert.equal(parseBusinessEdit({ name: "a", valueProps: [...Array(10).fill(""), ...Array(20).fill("x")] }).value_props.length, 20);
for (const bad of [null, undefined, "x", 3, [], [valid], { ...valid, name: "   " }, { ...valid, name: "" }, { ...valid, name: undefined }, { ...valid, name: 5 }, { ...valid, domain: 1 }, { ...valid, summary: {} }, { ...valid, location: [] }, { ...valid, headline: true }, { ...valid, valueProps: "a" }, { ...valid, valueProps: ["a", 2] }, { ...valid, buyerSearches: {} }]) {
  assert.equal(parseBusinessEdit(bad), null, `rejects ${JSON.stringify(bad)}`);
}

// 2. editBusiness: negocio ajeno → 404 sin PATCH; propio → PATCH solo con los 7 campos (nunca user ni otros).
reset({ [OWNER]: NEW, [OTHER]: FOREIGN }, [row(NEW, OWNER, "2026-11-03"), row(FOREIGN, OTHER, "2026-11-01")]);
assert.deepEqual(await editBusiness(OWNER, FOREIGN, valid), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await editBusiness(OWNER, "bad id", valid), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await editBusiness(OWNER, NEW, { name: "" }), { ok: false, status: 400, code: "invalid_request" });
assert.equal(sent("PATCH", "businesses").length, 0);
assert.equal(state.businesses[FOREIGN].name, FOREIGN);
const edited = await editBusiness(OWNER, NEW, { ...valid, user: OTHER, id: FOREIGN, country: "XX", onboarding_step: "done", competitors: [{ name: "x" }] });
assert.equal(edited.ok, true);
assert.equal(edited.value.name, "Acme");
assert.deepEqual(edited.value.valueProps, ["a", "b"]);
const [patch] = sent("PATCH", "businesses");
assert.equal(patch.path, `/api/collections/businesses/records/${NEW}`);
assert.deepEqual(Object.keys(patch.body).sort(), ["buyer_searches", "domain", "headline", "location", "name", "summary", "value_props"]);
assert.equal(state.businesses[NEW].user, OWNER);

// 3. deleteBusiness: ajeno o id inválido → 404 y ningún DELETE.
reset({ [OWNER]: NEW, [OTHER]: FOREIGN }, [row(NEW, OWNER, "2026-11-03"), row(FOREIGN, OTHER, "2026-11-01")]);
assert.deepEqual(await deleteBusiness(OWNER, FOREIGN), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await deleteBusiness(OWNER, "../users/x"), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await deleteBusiness(OWNER, "zzzz00000000001"), { ok: false, status: 404, code: "not_found" });
assert.equal(sent("DELETE", "businesses").length, 0);
assert.equal(sent("PATCH", "users").length, 0);
assert.ok(state.businesses[FOREIGN]);
assert.equal(sent("PATCH", "businesses").length, 0);

// 4. Borrar el activo activa el más reciente que queda.
reset({ [OWNER]: NEW }, [row(OLD, OWNER, "2026-11-01"), row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03"), row(FOREIGN, OTHER, "2026-11-04")]);
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: true, value: { deletedId: NEW, activeId: MID } });
assert.equal(state.users[OWNER], MID);
// Borrado lógico: la fila sigue en la base con active = false y no hay DELETE.
assert.equal(state.businesses[NEW].active, false);
assert.equal(sent("DELETE", "businesses").length, 0);

// 4b. El negocio se marca inactivo en PocketBase ANTES de cerrar la sesión de WhatsApp (que va con su dueño).
const order = state.calls.filter((c) => c.method === "STOP_WHATSAPP" || (c.method === "PATCH" && c.path === `/api/collections/businesses/records/${NEW}`));
assert.deepEqual(order.map((c) => c.method), ["PATCH", "STOP_WHATSAPP"]);
assert.deepEqual(order[0].body, { active: false });
assert.deepEqual([order[1].path, order[1].body], [NEW, OWNER]);
// Best-effort: el worker caído no impide borrar.
reset({ [OWNER]: NEW }, [row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03")]);
state.whatsapp.fail = true;
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: true, value: { deletedId: NEW, activeId: MID } });
assert.equal(state.businesses[NEW].active, false);
state.whatsapp.fail = false;
// Sin worker configurado no se llama.
reset({ [OWNER]: NEW }, [row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03")]);
state.whatsapp.configured = false;
await deleteBusiness(OWNER, NEW);
assert.equal(state.calls.filter((c) => c.method === "STOP_WHATSAPP").length, 0);
state.whatsapp.configured = true;

// 5. El último negocio no se borra (409 last_business): ni DELETE, ni WhatsApp, ni users.
reset({ [OWNER]: NEW }, [row(NEW, OWNER, "2026-11-03"), row(FOREIGN, OTHER, "2026-11-04")]);
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: false, status: 409, code: "last_business" });
assert.ok(state.businesses[NEW]);
assert.equal(sent("DELETE", "businesses").length, 0);
assert.equal(sent("PATCH", "users").length, 0);
assert.equal(state.calls.filter((c) => c.method === "STOP_WHATSAPP").length, 0);

// 5b. Check-then-act: otro borrado concurrente deja 0 vivos tras desactivar este → se revierte (active = true), 409, sin WhatsApp ni cambio de activo.
reset({ [OWNER]: NEW }, [row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03")]);
state.raceWith = MID;
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: false, status: 409, code: "last_business" });
assert.equal(state.businesses[NEW].active, true);
assert.equal(state.calls.filter((c) => c.method === "STOP_WHATSAPP").length, 0);
assert.equal(sent("PATCH", "users").length, 0);
assert.deepEqual(sent("PATCH", "businesses").map((c) => c.body), [{ active: false }, { active: true }]);

// 6. Borrar uno no activo mantiene el activo sin tocar users.
reset({ [OWNER]: NEW }, [row(OLD, OWNER, "2026-11-01"), row(NEW, OWNER, "2026-11-03")]);
assert.deepEqual(await deleteBusiness(OWNER, OLD), { ok: true, value: { deletedId: OLD, activeId: NEW } });
assert.equal(state.users[OWNER], NEW);
assert.equal(sent("PATCH", "users").length, 0);

// Un negocio borrado ya no se edita ni se vuelve a borrar (404) y no cuenta para "el último".
reset({ [OWNER]: MID }, [{ ...row(OLD, OWNER, "2026-11-01"), active: false }, row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03")]);
assert.deepEqual(await editBusiness(OWNER, OLD, valid), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await deleteBusiness(OWNER, OLD), { ok: false, status: 404, code: "not_found" });
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: true, value: { deletedId: NEW, activeId: MID } });
assert.deepEqual(await deleteBusiness(OWNER, MID), { ok: false, status: 409, code: "last_business" });
assert.equal(sent("DELETE", "businesses").length, 0);

// Sin activo válido previo (apuntaba a uno ajeno): tras borrar se activa el más reciente propio.
reset({ [OWNER]: FOREIGN }, [row(OLD, OWNER, "2026-11-01"), row(MID, OWNER, "2026-11-02"), row(FOREIGN, OTHER, "2026-11-04")]);
assert.deepEqual(await deleteBusiness(OWNER, OLD), { ok: true, value: { deletedId: OLD, activeId: MID } });
assert.equal(state.users[OWNER], MID);

// Sin la columna businesses.active (migración sin aplicar) el borrado NO finge éxito: 503 migration_pending, sin PATCH ni WhatsApp ni cambio de activo.
reset({ [OWNER]: NEW }, [row(MID, OWNER, "2026-11-02"), row(NEW, OWNER, "2026-11-03")]);
state.noActiveColumn = true;
assert.deepEqual(await deleteBusiness(OWNER, NEW), { ok: false, status: 503, code: "migration_pending" });
assert.equal(sent("PATCH", "businesses").length, 0);
assert.equal(sent("PATCH", "users").length, 0);
assert.equal(state.calls.filter((c) => c.method === "STOP_WHATSAPP").length, 0);
state.noActiveColumn = false;

console.log("business-admin selfcheck OK");
