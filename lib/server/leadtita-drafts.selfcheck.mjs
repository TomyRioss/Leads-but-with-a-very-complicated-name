// Run: node lib/server/leadtita-drafts.selfcheck.mjs
// Borradores de Leadtita en proposals: idempotentes por source_ref, negocio activo, sin campaña, marcado como enviado
// solo de las propias. PocketBase y el negocio activo son falsos: nada sale de este proceso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  // proposals en memoria; el filtro se interpreta por coincidencia simple de lo que manda el módulo.
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    const db = () => globalThis.__draftsCheck;
    const BASE = "/api/collections/proposals/records";
    export async function pocketBaseFetch(path, init = {}) {
      const method = init.method ?? "GET";
      db().calls.push({ path, method });
      if (method === "GET" && path.startsWith(BASE + "?")) {
        const filter = new URLSearchParams(path.split("?")[1]).get("filter");
        const user = JSON.parse(filter.match(/^user = ("[^"]*")/)[1]);
        if (!filter.includes('source = "leadtita"')) throw new Error("filter without source");
        const refs = [...filter.matchAll(/source_ref = ("[^"]*")/g)].map((m) => JSON.parse(m[1]));
        const ids = [...filter.matchAll(/(?:^|[ (])id = ("[^"]*")/g)].map((m) => JSON.parse(m[1]));
        const notSent = filter.includes('status != "sent"');
        if (db().hideOnce) { db().hideOnce = false; return { items: [] }; }
        const items = db().rows.filter((r) => r.user === user && r.source === "leadtita"
          && (!refs.length || refs.includes(r.source_ref)) && (!ids.length || ids.includes(r.id)) && (!notSent || r.status !== "sent"));
        return { items: items.map((r) => ({ id: r.id, channel: r.channel, source_ref: r.source_ref })) };
      }
      if (method === "POST" && path === BASE) {
        if (db().failCreate) throw new PocketBaseRequestError("boom", 500);
        const record = JSON.parse(init.body);
        if (record.source_ref && db().rows.some((r) => r.user === record.user && r.source_ref === record.source_ref)) throw new PocketBaseRequestError("unique", 400);
        const id = "prop" + String(++db().seq).padStart(11, "0");
        db().rows.push({ id, ...record });
        return { id };
      }
      const one = path.match(/^\\/api\\/collections\\/proposals\\/records\\/([^?]+)$/);
      if (method === "PATCH" && one) {
        const row = db().rows.find((r) => r.id === decodeURIComponent(one[1]));
        if (!row) throw new PocketBaseRequestError("not found", 404);
        Object.assign(row, JSON.parse(init.body));
        return row;
      }
      throw new Error("unexpected pocketbase call " + method + " " + path);
    }`,
  "@/lib/server/workspace/active": `export async function getActiveBusinessId(userId) { return globalThis.__draftsCheck.active[userId] ?? ""; }`,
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
const NOBIZ = "nobiz0000000001";
const BIZ = "bizA00000000001";
const LEAD = "lead00000000001";
const state = globalThis.__draftsCheck = { rows: [], calls: [], seq: 0, active: { [OWNER]: BIZ, [OTHER]: "bizB00000000001" }, failCreate: false, hideOnce: false };
const errors = [];
console.error = (...args) => errors.push(args);

const { saveLeadtitaDrafts, markLeadtitaDraftsSent, LEADTITA_DRAFTS_MAX } = await import("./leadtita-drafts.ts");
assert.equal(LEADTITA_DRAFTS_MAX, 10);

const items = [
  { leadId: LEAD, leadName: "Cafe Uno", channel: "gmail", to: "a@uno.co", subject: "Hola", body: "Propuesta uno" },
  { leadName: "Bar Dos", channel: "whatsapp", to: "5491100000000", subject: "ignorado", body: "Propuesta dos" },
];

// 1. Dos items → dos propuestas leadtita en borrador, negocio activo, sin campaña.
const ids = await saveLeadtitaDrafts(OWNER, items);
assert.equal(ids.length, 2);
assert.ok(ids.every((id) => typeof id === "string"));
assert.equal(state.rows.length, 2);
const [gmail, whatsapp] = ids.map((id) => state.rows.find((r) => r.id === id));
for (const row of [gmail, whatsapp]) {
  assert.equal(row.user, OWNER);
  assert.equal(row.business, BIZ);
  assert.equal(row.source, "leadtita");
  assert.equal(row.status, "draft");
  assert.equal(row.error, "");
  assert.equal(row.source_ref.length, 40);
  assert.ok(!("campaign" in row));
}
assert.deepEqual([gmail.channel, gmail.lead, gmail.lead_name, gmail.to, gmail.subject, gmail.body], ["gmail", LEAD, "Cafe Uno", "a@uno.co", "Hola", "Propuesta uno"]);
assert.deepEqual([whatsapp.channel, whatsapp.subject, whatsapp.body], ["whatsapp", "", "Propuesta dos"]);
assert.ok(!("lead" in whatsapp));

// 2. Turno reintentado: mismos ids, sin registros nuevos; duplicados en la misma llamada → mismo id.
assert.deepEqual(await saveLeadtitaDrafts(OWNER, items), ids);
assert.deepEqual(await saveLeadtitaDrafts(OWNER, [items[0], items[0]]), [ids[0], ids[0]]);
assert.equal(state.rows.length, 2);
// Carrera con el índice único: la consulta no lo ve, el POST choca (400) y se reusa la fila existente.
state.hideOnce = true;
assert.deepEqual(await saveLeadtitaDrafts(OWNER, [items[1]]), [ids[1]]);
assert.equal(state.rows.length, 2);

// 3. Marcar enviados: status sent + sent_at + texto final editado en la tarjeta; ids de otro usuario no se tocan.
const [foreign] = await saveLeadtitaDrafts(OTHER, [items[0]]);
assert.ok(foreign && foreign !== ids[0]);
const refs = [gmail.source_ref, whatsapp.source_ref];
await markLeadtitaDraftsSent(OWNER, [
  { id: ids[0], subject: "Hola editado", body: "Cuerpo editado" },
  { id: ids[1], subject: "no aplica a whatsapp", body: "WhatsApp editado" },
  { id: foreign, body: "ajeno" }, { id: "bad id" },
]);
assert.equal(gmail.status, "sent");
assert.equal(whatsapp.status, "sent");
assert.match(gmail.sent_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
assert.deepEqual([gmail.subject, gmail.body], ["Hola editado", "Cuerpo editado"]);
assert.deepEqual([whatsapp.subject, whatsapp.body], ["", "WhatsApp editado"]);
// El ref queda liberado ("<ref>:sent:<id>", ≤ 64 del esquema) para poder volver a preparar el mismo mensaje.
assert.equal(gmail.source_ref, `${refs[0]}:sent:${ids[0]}`);
assert.equal(whatsapp.source_ref, `${refs[1]}:sent:${ids[1]}`);
assert.ok(gmail.source_ref.length <= 64);
const foreignRow = state.rows.find((r) => r.id === foreign);
assert.equal(foreignRow.status, "draft");
assert.ok(!foreignRow.sent_at);
// Ya enviados: no se vuelven a parchear.
const patchesBefore = state.calls.filter((c) => c.method === "PATCH").length;
await markLeadtitaDraftsSent(OWNER, ids.map((id) => ({ id, body: "otra vez" })));
assert.equal(state.calls.filter((c) => c.method === "PATCH").length, patchesBefore);
assert.equal(gmail.body, "Cuerpo editado");
// Sin texto final: solo cambia el estado, el texto guardado queda.
const [plain] = await saveLeadtitaDrafts(OWNER, [{ ...items[1], body: "sin edición" }]);
await markLeadtitaDraftsSent(OWNER, [{ id: plain }]);
assert.deepEqual([state.rows.find((r) => r.id === plain).status, state.rows.find((r) => r.id === plain).body], ["sent", "sin edición"]);

// 3b. El mismo mensaje preparado de nuevo después de enviado → borrador nuevo (no reusa el enviado).
const again = await saveLeadtitaDrafts(OWNER, items);
assert.ok(again.every((id, index) => typeof id === "string" && id !== ids[index]));
assert.deepEqual(again.map((id) => state.rows.find((r) => r.id === id).status), ["draft", "draft"]);
assert.deepEqual(await saveLeadtitaDrafts(OWNER, items), again); // y sigue siendo idempotente

// 4. Sin negocio activo → nulls, sin registros, sin throw.
const rowsBefore = state.rows.length;
assert.deepEqual(await saveLeadtitaDrafts(NOBIZ, items), [null, null]);
assert.equal(state.rows.length, rowsBefore);

// 5. PocketBase falla al crear → nulls, sin throw (un fallo de guardado no rompe la tarjeta).
state.failCreate = true;
assert.deepEqual(await saveLeadtitaDrafts(OWNER, [{ ...items[0], body: "nuevo cuerpo" }, { ...items[1], body: "otro" }]), [null, null]);
state.failCreate = false;
assert.equal(state.rows.length, rowsBefore);
assert.ok(errors.length > 0);
await markLeadtitaDraftsSent(OWNER, [{ id: "zzzz00000000001" }]); // sin coincidencias: no falla

// 6. Más items que el tope → null después del tope; leadId inválido se descarta; cuerpo vacío o canal inválido → null.
const many = Array.from({ length: LEADTITA_DRAFTS_MAX + 2 }, (_, i) => ({ leadId: i === 0 ? "not-a-record-id" : undefined, leadName: `Lead ${i}`, channel: "whatsapp", to: "54911", body: `cuerpo ${i}` }));
const capped = await saveLeadtitaDrafts(OWNER, many);
assert.equal(capped.length, LEADTITA_DRAFTS_MAX + 2);
assert.ok(capped.slice(0, LEADTITA_DRAFTS_MAX).every((id) => typeof id === "string"));
assert.deepEqual(capped.slice(LEADTITA_DRAFTS_MAX), [null, null]);
assert.ok(!("lead" in state.rows.find((r) => r.id === capped[0])));
assert.deepEqual(await saveLeadtitaDrafts(OWNER, [{ leadName: "x", channel: "gmail", to: "a@b.co", body: "   " }, { leadName: "x", channel: "sms", to: "1", body: "hola" }]), [null, null]);
// Truncado a los límites del esquema.
const [long] = await saveLeadtitaDrafts(OWNER, [{ leadName: "n".repeat(300), channel: "gmail", to: "t".repeat(600), subject: "s".repeat(300), body: "b".repeat(6000) }]);
const longRow = state.rows.find((r) => r.id === long);
assert.deepEqual([longRow.lead_name.length, longRow.to.length, longRow.subject.length, longRow.body.length], [255, 500, 200, 5000]);

console.log("leadtita-drafts selfcheck OK");
