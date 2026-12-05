// Run: node --experimental-strip-types lib/server/teams/conversation-view.selfcheck.mjs
// Ver conversaciones de Leadtita del equipo: dueño y admin leen; vendedor, otro negocio y la conversación del dueño (siendo admin) no.
// Solo salen los mensajes de turnos de este negocio posteriores al ingreso del autor, sin contenido de adjuntos ni respuestas derivadas de Drive.
// PocketBase es falso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/leadtita-conversations": `export const isClientId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);`,
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path) {
      const db = globalThis.__db;
      const url = decodeURIComponent(path.replace(/\\+/g, " "));
      const single = (rows, id) => { const row = rows.find((item) => item.id === id); if (!row) throw new PocketBaseRequestError("not found", 404); return row; };
      const quoted = (name) => url.match(new RegExp(name + ' = "([^"]+)"'))?.[1];
      let match;
      if ((match = url.match(/^\\/api\\/collections\\/team_activity\\/records\\/([^?]+)/))) return single(db.activity, match[1]);
      if (url.startsWith("/api/collections/team_activity/records?")) {
        const items = db.activity.filter((row) => row.actor === quoted("actor") && row.target_id === quoted("target_id") && row.action === "leadtita_message")
          .sort((a, b) => b.created.localeCompare(a.created));
        return { items };
      }
      if ((match = url.match(/^\\/api\\/collections\\/businesses\\/records\\/([^?]+)/))) return single(db.businesses, match[1]);
      if ((match = url.match(/^\\/api\\/collections\\/users\\/records\\/([^?]+)/))) return single(db.users, match[1]);
      if (url.startsWith("/api/collections/business_members/records?")) return { items: db.members.filter((row) => row.business === quoted("business") && row.user === quoted("user")) };
      if (url.startsWith("/api/collections/leadtita_conversations/records?")) return { items: db.conversations.filter((row) => row.user === quoted("user") && row.client_id === quoted("client_id")) };
      throw new Error("unexpected pocketbase call " + path);
    }`,
};
const hooks = `
const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (specifier in stubs) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const { readTeamConversation } = await import(new URL("./conversation-view.ts", import.meta.url).href);
const { belongsToBusiness, canViewConversation } = await import(new URL("../../teams-conversation.ts", import.meta.url).href);

const ms = (iso) => Date.parse(iso);
const pb = (iso) => iso.replace("T", " ");
const msg = (role, at, content, extra = {}) => ({ role, content, at: ms(at), ...extra });

globalThis.__db = {
  businesses: [{ id: "bizOne000000001", created: pb("2026-01-01T00:00:00Z") }, { id: "bizTwo000000001", created: pb("2026-01-01T00:00:00Z") }],
  users: [{ id: "uSeller0000001", name: "Ana", email: "ana@example.com" }, { id: "uOwner00000001", name: "Dueña", email: "owner@example.com" }],
  members: [
    { business: "bizOne000000001", user: "uSeller0000001", role: "seller", created: pb("2026-11-01T00:00:00Z") },
    { business: "bizTwo000000001", user: "uSeller0000001", role: "seller", created: pb("2026-11-05T00:00:00Z") },
    { business: "bizOne000000001", user: "uAdmin00000001", role: "admin", created: pb("2026-11-02T00:00:00Z") },
  ],
  activity: [
    { id: "actSellerOne001", business: "bizOne000000001", actor: "uSeller0000001", action: "leadtita_message", target_type: "conversation", target_id: "conv1", created: pb("2026-11-10T10:00:02Z") },
    { id: "actSellerTwo001", business: "bizTwo000000001", actor: "uSeller0000001", action: "leadtita_message", target_type: "conversation", target_id: "conv1", created: pb("2026-11-10T11:00:03Z") },
    { id: "actOwnerOne0001", business: "bizOne000000001", actor: "uOwner00000001", action: "leadtita_message", target_type: "conversation", target_id: "conv9", created: pb("2026-11-10T09:00:02Z") },
    { id: "actSearch000001", business: "bizOne000000001", actor: "uSeller0000001", action: "lead_search", target_type: "batch", target_id: "conv1", created: pb("2026-11-10T09:30:00Z") },
  ],
  conversations: [
    {
      user: "uSeller0000001", client_id: "conv1", title: "Dentistas", is_active: true,
      messages: [
        msg("user", "2026-10-20T10:00:00Z", "ANTES DE INGRESAR"),
        msg("assistant", "2026-10-20T10:00:03Z", "respuesta previa al ingreso"),
        msg("user", "2026-11-10T10:00:00Z", "Buscame dentistas", { attachments: [{ name: "leads.csv", kind: "csv", size: 10, text: "SECRET_CSV_CONTENT", csv: { totalRows: 40 } }] }),
        msg("assistant", "2026-11-10T10:00:03Z", "Listo, encontré 12"),
        msg("user", "2026-11-10T11:00:00Z", "MENSAJE DEL NEGOCIO DOS"),
        msg("assistant", "2026-11-10T11:00:04Z", "respuesta del negocio dos"),
        msg("user", "2026-11-10T12:00:00Z", "TURNO FALLIDO SIN REGISTRO"),
        msg("user", "2026-11-11T09:00:00Z", "Mirá este drive", { attachments: [{ name: "Drive.csv", kind: "csv", size: 0 }] }),
      ],
    },
    { user: "uOwner00000001", client_id: "conv9", title: "Privada del dueño", is_active: true, messages: [msg("user", "2026-11-10T09:00:00Z", "hola", { attachments: [{ name: "Drive.csv", kind: "csv", size: 0 }] }), msg("assistant", "2026-11-10T09:00:03Z", "SECRETO DE DRIVE")] },
  ],
};

const scope = (businessId, actorId, role, ownerUserId = "uOwner00000001") => ({ userId: ownerUserId, ownerUserId, actorId, businessId, role });
const owner = scope("bizOne000000001", "uOwner00000001", "owner");
const admin = scope("bizOne000000001", "uAdmin00000001", "admin");
const seller = scope("bizOne000000001", "uSeller0000001", "seller");
const otherOwner = scope("bizTwo000000001", "uOtherOwner001", "owner", "uOtherOwner001");
const contents = (result) => result.value.messages.map((message) => message.content);

// Dueño y admin leen la conversación del vendedor: solo los dos mensajes del turno de este negocio posterior al ingreso.
for (const viewer of [owner, admin]) {
  const result = await readTeamConversation(viewer, "actSellerOne001");
  assert.equal(result.ok, true);
  assert.deepEqual(contents(result), ["Buscame dentistas", "Listo, encontré 12"]);
  assert.equal(result.value.title, "Dentistas");
  assert.deepEqual(result.value.actor, { id: "uSeller0000001", name: "Ana", email: "ana@example.com", role: "seller" });
  const text = JSON.stringify(result.value);
  for (const hidden of ["SECRET_CSV_CONTENT", "ANTES DE INGRESAR", "previa al ingreso", "NEGOCIO DOS", "FALLIDO", "Mirá este drive"]) assert.ok(!text.includes(hidden), `no debe exponer: ${hidden}`);
  // Adjunto: solo metadatos.
  assert.deepEqual(result.value.messages[0].attachments, [{ name: "leads.csv", kind: "csv", rows: 40, source: "upload" }]);
}

// El mismo usuario en el otro negocio: ese dueño ve solo el turno de su negocio.
const second = await readTeamConversation(scope("bizTwo000000001", "uOtherOwner001", "owner", "uOtherOwner001"), "actSellerTwo001");
assert.equal(second.ok, true);
assert.deepEqual(contents(second), ["MENSAJE DEL NEGOCIO DOS", "respuesta del negocio dos"]);

// Vendedor: 403 (aunque sea su propia conversación). Otro negocio: 403. El admin no lee la del dueño; el dueño sí.
assert.deepEqual(await readTeamConversation(seller, "actSellerOne001"), { ok: false, status: 403, code: "forbidden" });
assert.deepEqual(await readTeamConversation(otherOwner, "actSellerOne001"), { ok: false, status: 403, code: "forbidden" });
assert.deepEqual(await readTeamConversation(admin, "actOwnerOne0001"), { ok: false, status: 403, code: "forbidden" });
const own = await readTeamConversation(owner, "actOwnerOne0001");
assert.equal(own.ok, true);
// Google API Limited Use: la respuesta armada con un archivo de Drive no se muestra.
assert.equal(own.value.messages[1].redacted, "drive");
assert.ok(!JSON.stringify(own.value).includes("SECRETO DE DRIVE"));
// Sin negocio activo: 403.
assert.equal((await readTeamConversation({ ...owner, businessId: "" }, "actSellerOne001")).status, 403);

// Filas que no son un mensaje a Leadtita, ids inexistentes o inválidos: 404.
assert.equal((await readTeamConversation(owner, "actSearch000001")).status, 404);
assert.equal((await readTeamConversation(owner, "noExiste000001")).status, 404);
assert.equal((await readTeamConversation(owner, "../etc")).status, 404);

// Reglas puras.
assert.equal(canViewConversation("seller", "a", "seller", "a"), false);
assert.equal(canViewConversation("admin", "a", "admin", "b"), true);
assert.equal(canViewConversation("admin", "a", "owner", "o"), false);
assert.equal(canViewConversation("owner", "o", "admin", "a"), true);
assert.equal(canViewConversation(null, "a", "seller", "b"), false);
const rows = [{ business: "b1", at: ms("2026-11-10T10:00:02Z") }, { business: "b2", at: ms("2026-11-10T11:00:03Z") }];
assert.equal(belongsToBusiness(ms("2026-11-10T10:00:05Z"), rows, "b1", 0), true, "la respuesta llega unos segundos después del registro");
assert.equal(belongsToBusiness(ms("2026-11-10T10:30:00Z"), rows, "b1", 0), false);
assert.equal(belongsToBusiness(ms("2026-11-10T11:00:00Z"), rows, "b1", 0), false);
assert.equal(belongsToBusiness(ms("2026-11-10T12:00:00Z"), rows, "b2", 0), false, "sin turno registrado no hay negocio");
assert.equal(belongsToBusiness(null, rows, "b1", 0), false);
assert.equal(belongsToBusiness(ms("2026-11-10T10:00:00Z"), rows, "b1", ms("2026-11-11T00:00:00Z")), false, "anterior al ingreso");

console.log("conversation-view selfcheck ok");
