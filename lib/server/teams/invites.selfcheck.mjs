// Run: node --experimental-strip-types lib/server/teams/invites.selfcheck.mjs
// Invitaciones de equipo con PocketBase falso (en memoria): token solo hasheado, link reutilizable, mail de un solo uso, vencido, revocado, email_mismatch.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const db = globalThis.__invites;
      const [base, query = ""] = path.split("?");
      const params = new URLSearchParams(query);
      const method = init.method ?? "GET";
      if (base === "/api/collections/team_invites/records" && method === "POST") {
        const row = { id: "inv" + (db.rows.length + 1), ...JSON.parse(init.body) };
        db.rows.push(row);
        return row;
      }
      if (base === "/api/collections/team_invites/records") {
        const filter = params.get("filter") ?? "";
        const hash = filter.match(/token_hash = "([^"]+)"/)?.[1];
        if (hash) {
          const row = db.rows.find((item) => item.token_hash === hash);
          return { items: row ? [{ ...row, expand: { business: db.business } }] : [] };
        }
        const creator = filter.match(/created_by = "([^"]+)"/)?.[1];
        return { items: db.rows.filter((row) => row.business === db.business.id && row.revoked === false && (!creator || row.created_by === creator)) };
      }
      if (base === "/api/collections/subscriptions/records") return { items: [] }; // límite de equipo: sin plan = tope global
      const id = base.split("/").pop();
      const row = db.rows.find((item) => item.id === id);
      if (method === "PATCH") {
        const body = JSON.parse(init.body);
        for (const [key, value] of Object.entries(body)) {
          if (key.endsWith("+")) row[key.slice(0, -1)] = (row[key.slice(0, -1)] ?? 0) + value;
          else if (key.endsWith("-")) row[key.slice(0, -1)] = (row[key.slice(0, -1)] ?? 0) - value;
          else row[key] = value;
        }
        return { ...row };
      }
      if (method === "DELETE") { db.rows.splice(db.rows.indexOf(row), 1); return null; }
      if (!row) throw new PocketBaseRequestError("not found", 404);
      return row;
    }`,
  "@/lib/server/teams/access": `
    export const isId = (value) => typeof value === "string" && /^[a-zA-Z0-9]{1,30}$/.test(value);
    export async function findMemberRow(userId) { return globalThis.__invites.members.get(userId) ?? null; }
    export async function countActiveMembers() { return [...globalThis.__invites.members.values()].filter((member) => member.active).length + (globalThis.__invites.extraMembers ?? 0); }
    export async function addMember(businessId, userId, role) {
      const db = globalThis.__invites;
      if (db.business.user === userId) return false;
      db.members.set(userId, { role, active: true });
      if (db.bumpAfterAdd) db.extraMembers = db.bumpAfterAdd; // simula altas paralelas que llenan el equipo justo después
      return true;
    }
    export async function removeNewMember(businessId, userId) { globalThis.__invites.members.delete(userId); }`,
  "@/lib/server/teams/activity": `export const logTeamActivity = (scope, action, options) => globalThis.__invites.logs.push({ scope, action, options });`,
  "@/lib/server/workspace/active": `export const setActiveBusiness = async (userId, businessId) => { globalThis.__invites.active.set(userId, businessId); return true; };`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const db = { rows: [], members: new Map(), active: new Map(), logs: [], business: { id: "biz1", name: "Acme", user: "owner1", active: true } };
globalThis.__invites = db;
const { acceptInvite, countRecentMailInvites, createInvite, hashInviteToken, inviteUrl, isInviteToken, listPendingInvites, peekInvite, peekInviteWithBusiness, revokeInvite, revokeInvitesCreatedBy } = await import(new URL("./invites.ts", import.meta.url).href);

// Token: 32 bytes en base64url; la base guarda solo el sha256.
const link = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1" });
assert.ok(isInviteToken(link.token));
assert.equal(db.rows[0].token_hash, hashInviteToken(link.token));
assert.ok(!JSON.stringify(db.rows).includes(link.token), "el token en claro nunca se guarda");
assert.equal(inviteUrl("https://leadta.app", link.token), `https://leadta.app/teams/join?token=${link.token}`);
assert.equal(link.invite.kind, "link");
assert.equal(link.invite.role, "seller");
assert.equal(link.invite.email, "");
assert.ok(Date.parse(link.invite.expiresAt) - Date.now() > 6.9 * 86_400_000);
assert.equal(isInviteToken("short"), false);
assert.deepEqual(await peekInvite("short"), { ok: false, code: "invalid_token" });
assert.deepEqual(await peekInvite("x".repeat(43)), { ok: false, code: "invalid_token" });

// peek no consume.
const peeked = await peekInvite(link.token);
assert.equal(peeked.ok, true);
assert.deepEqual(peeked.invite, { id: link.invite.id, businessId: "biz1", businessName: "Acme", role: "seller", kind: "link", email: "" });
assert.equal(db.rows[0].uses, 0);

// Link reutilizable: dos usuarios distintos entran con el rol del link; uses++ por aceptación.
const first = await acceptInvite(link.token, { id: "userA", email: "a@x.com" });
assert.deepEqual(first, { ok: true, businessId: "biz1", role: "seller", ownerUserId: "owner1" });
assert.equal(db.members.get("userA").role, "seller");
assert.equal(db.active.get("userA"), "biz1", "deja el negocio activo");
assert.equal(db.logs.at(-1).action, "member_joined");
assert.equal(db.logs.at(-1).scope.actorId, "userA");
const second = await acceptInvite(link.token, { id: "userB", email: "b@x.com" });
assert.equal(second.ok, true);
assert.equal(db.rows[0].uses, 2);
// Quien ya es miembro: idempotente, no cambia su rol ni gasta un uso.
db.members.set("userA", { role: "admin", active: true });
const again = await acceptInvite(link.token, { id: "userA", email: "a@x.com" });
assert.deepEqual(again, { ok: true, businessId: "biz1", role: "admin", ownerUserId: "owner1" });
assert.equal(db.rows[0].uses, 2);
// El dueño no se invita a su propio negocio.
assert.deepEqual(await acceptInvite(link.token, { id: "owner1", email: "o@x.com" }), { ok: false, code: "forbidden" });

// Listado: sin token ni hash; solo vigentes.
const pending = await listPendingInvites("biz1");
assert.equal(pending.length, 1);
assert.deepEqual(Object.keys(pending[0]).sort(), ["email", "expiresAt", "id", "kind", "role", "uses"]);

// Revocada: ya no sirve; otro negocio no la puede revocar.
assert.equal(await revokeInvite("otherbiz", link.invite.id), false);
assert.equal(await revokeInvite("biz1", link.invite.id), true);
assert.deepEqual(await acceptInvite(link.token, { id: "userC", email: "c@x.com" }), { ok: false, code: "invalid_token" });
assert.equal((await peekInviteWithBusiness(link.token)).code, "invalid_token");
assert.equal((await listPendingInvites("biz1")).length, 0);
assert.equal(await revokeInvite("biz1", "nope"), false);

// Mail: un solo uso y solo para ese email.
const mail = await createInvite({ businessId: "biz1", kind: "email", role: "admin", email: "guest@x.com", createdBy: "owner1" });
assert.deepEqual(await acceptInvite(mail.token, { id: "userD", email: "other@x.com" }), { ok: false, code: "email_mismatch" });
assert.equal(db.rows.at(-1).uses, 0, "el email incorrecto no gasta el uso");
const okMail = await acceptInvite(mail.token, { id: "userE", email: "Guest@X.com" });
assert.deepEqual(okMail, { ok: true, businessId: "biz1", role: "admin", ownerUserId: "owner1" });
assert.equal(db.rows.at(-1).accepted_by, "userE");
assert.deepEqual(await acceptInvite(mail.token, { id: "userF", email: "guest@x.com" }), { ok: false, code: "invalid_token" }, "segundo uso del mail");
assert.equal((await listPendingInvites("biz1")).length, 0, "el mail usado deja de figurar");

// Carrera: dos aceptaciones simultáneas del mismo mail, gana una sola.
const race = await createInvite({ businessId: "biz1", kind: "email", role: "seller", email: "race@x.com", createdBy: "owner1" });
const results = await Promise.all([acceptInvite(race.token, { id: "userG", email: "race@x.com" }), acceptInvite(race.token, { id: "userH", email: "race@x.com" })]);
assert.equal(results.filter((result) => result.ok).length, 1);

// Vencida: 410 con el nombre del negocio.
const old = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1" });
db.rows.at(-1).expires_at = "2020-01-01 00:00:00.000Z";
assert.deepEqual(await acceptInvite(old.token, { id: "userI", email: "i@x.com" }), { ok: false, code: "expired" });
assert.deepEqual(await peekInvite(old.token), { ok: false, code: "expired" });
const expiredPeek = await peekInviteWithBusiness(old.token);
assert.equal(expiredPeek.code, "expired");
assert.equal(expiredPeek.businessName, "Acme");
assert.equal((await listPendingInvites("biz1")).length, 0);

// Quien fue quitado (active=false, oculto en /teams) y recibe una invitación nueva vuelve: se reactiva su misma fila (sin duplicar).
const live = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "adminX" });
const reinvite = await createInvite({ businessId: "biz1", kind: "email", role: "seller", email: "r@x.com", createdBy: "owner1" });
db.members.set("userR", { role: "seller", active: false });
const membersBefore = db.members.size;
assert.deepEqual(await acceptInvite(reinvite.token, { id: "userR", email: "r@x.com" }), { ok: true, businessId: "biz1", role: "seller", ownerUserId: "owner1" });
assert.equal(db.members.get("userR").active, true, "la invitación nueva lo reactiva");
assert.equal(db.members.size, membersBefore, "no se duplica la fila");
// Al quitar o degradar a quien creó links, sus invitaciones vigentes se revocan.
const other = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "someoneElse" });
assert.equal(await revokeInvitesCreatedBy("biz1", "adminX"), 1);
assert.deepEqual(await acceptInvite(live.token, { id: "userS", email: "s@x.com" }), { ok: false, code: "invalid_token" });
assert.equal((await acceptInvite(other.token, { id: "userT", email: "t@x.com" })).ok, true, "las de otros siguen");
// Link con tope de usos: se agota.
const capped = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1", maxUses: 1 });
assert.equal((await acceptInvite(capped.token, { id: "userU", email: "u@x.com" })).ok, true);
assert.deepEqual(await acceptInvite(capped.token, { id: "userV", email: "v@x.com" }), { ok: false, code: "invalid_token" });
// Carrera de link con max_uses=1: N aceptaciones paralelas, entra una sola y uses queda en 1.
const racing = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1", maxUses: 1 });
const racers = ["r1", "r2", "r3", "r4", "r5"];
const raced = await Promise.all(racers.map((id) => acceptInvite(racing.token, { id, email: `${id}@x.com` })));
assert.equal(raced.filter((result) => result.ok).length, 1, "solo uno entra con max_uses=1");
assert.equal(racers.filter((id) => db.members.has(id)).length, 1);
assert.equal(db.rows.find((row) => row.max_uses === 1 && row.id === racing.invite.id).uses, 1, "los perdedores devuelven su uso");
// El uso reclamado se devuelve si el alta falla.
const failing = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1", maxUses: 3 });
const failRow = db.rows.find((row) => row.id === failing.invite.id);
const realOwner = db.business.user;
db.business.user = "ownerSwap";
assert.deepEqual(await acceptInvite(failing.token, { id: "ownerSwap", email: "o2@x.com" }), { ok: false, code: "forbidden" });
db.business.user = realOwner;
assert.equal(failRow.uses, 0);
// Tope de equipo tras el alta (carrera): se deshace el alta y el uso.
db.bumpAfterAdd = 1000;
const lateFull = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1", maxUses: 5 });
assert.deepEqual(await acceptInvite(lateFull.token, { id: "userLate", email: "late@x.com" }), { ok: false, code: "team_full" });
assert.equal(db.members.has("userLate"), false, "alta revertida");
assert.equal(db.rows.find((row) => row.id === lateFull.invite.id).uses, 0, "uso devuelto");
db.bumpAfterAdd = 0;
db.extraMembers = 0;
// Tope de miembros activos del negocio.
db.extraMembers = 200;
const full = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1" });
assert.deepEqual(await acceptInvite(full.token, { id: "userW", email: "w@x.com" }), { ok: false, code: "team_full" });
db.extraMembers = 0;
assert.equal(typeof countRecentMailInvites, "function");

// Negocio borrado: el link deja de servir.
const dead = await createInvite({ businessId: "biz1", kind: "link", role: "seller", email: "", createdBy: "owner1" });
db.business.active = false;
assert.deepEqual(await peekInvite(dead.token), { ok: false, code: "invalid_token" });

console.log("team invites selfcheck ok");
