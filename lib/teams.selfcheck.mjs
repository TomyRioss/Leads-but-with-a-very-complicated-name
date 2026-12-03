// Run: node --experimental-strip-types lib/teams.selfcheck.mjs
// Roles, permisos, tope mensual y registro de actividad (todo puro, sin red).
import assert from "node:assert/strict";
import { buildActivityRecord, can, canGrantRole, cleanMailLabel, canManageTarget, capAllows, capRemaining, INVITE_DAYS, inviteExpiresAt, isInviteRole, monthStartIso, normalizeCap, sanitizeMeta, TEAM_ACTIONS } from "./teams.ts";
import { scopeFilters } from "./business-scope.ts";

// can(): owner todo; admin todo menos facturación y borrar el negocio; seller nada de gestión.
const PERMISSIONS = ["billing", "integrations_manage", "business_config", "business_delete", "team_manage", "leads_all"];
for (const permission of PERMISSIONS) assert.equal(can("owner", permission), true, `owner ${permission}`);
assert.deepEqual(PERMISSIONS.filter((permission) => can("admin", permission)), ["integrations_manage", "business_config", "team_manage", "leads_all"]);
assert.deepEqual(PERMISSIONS.filter((permission) => can("seller", permission)), []);
assert.equal(can(null, "leads_all"), false);
assert.equal(can(undefined, "team_manage"), false);

// El filtro de scope y can(leads_all) coinciden: solo el seller queda limitado a sus lotes.
for (const role of ["owner", "admin", "seller"]) {
  const filters = scopeFilters({ userId: "ownerid", businessId: "bizid", actorId: "actorid", role });
  assert.equal(filters.batch.includes("created_by"), !can(role, "leads_all"), `scope ${role}`);
}

// Gestión de miembros: nadie toca al owner; seller no gestiona.
assert.equal(canManageTarget("owner", "admin"), true);
assert.equal(canManageTarget("admin", "seller"), true);
assert.equal(canManageTarget("admin", "admin"), false, "un admin no gestiona a otros admins");
assert.equal(canGrantRole("admin", "admin"), false);
assert.equal(canGrantRole("admin", "seller"), true);
assert.equal(canGrantRole("owner", "admin"), true);
assert.equal(canGrantRole("seller", "seller"), false);
assert.equal(canManageTarget("admin", "owner"), false);
assert.equal(canManageTarget("owner", "owner"), false);
assert.equal(canManageTarget("seller", "seller"), false);
assert.equal(isInviteRole("admin") && isInviteRole("seller"), true);
assert.equal(isInviteRole("owner"), false);

// Tope mensual: 0 = sin tope; entra justo en el tope; un crédito de más no.
assert.equal(capAllows(0, 9999, 9999), true);
assert.equal(capAllows(10, 4, 6), true);
assert.equal(capAllows(10, 4, 7), false);
assert.equal(capAllows(10, 10, 0), true);
assert.equal(capAllows(-5, 100, 100), true);
assert.equal(capAllows(10, -3, 10), true, "gasto negativo cuenta como 0");
assert.equal(capRemaining(0, 5), Infinity);
assert.equal(capRemaining(10, 4), 6);
assert.equal(capRemaining(10, 25), 0);
assert.equal(normalizeCap(12.9), 12);
assert.equal(normalizeCap(-1), 0);
assert.equal(normalizeCap("x"), 0);

// Mes calendario en Buenos Aires (UTC-3): el 1 a las 00:00 local = 03:00Z.
assert.equal(monthStartIso(new Date("2026-12-15T12:00:00Z")), "2026-12-01T03:00:00.000Z");
assert.equal(monthStartIso(new Date("2026-12-01T01:00:00Z")), "2026-11-01T03:00:00.000Z", "la 1 AM UTC del 1 todavía es noviembre en Buenos Aires");
assert.equal(monthStartIso(new Date("2026-12-01T03:00:00Z")), "2026-12-01T03:00:00.000Z");
assert.equal(monthStartIso(new Date("2027-01-01T02:59:59Z")), "2026-12-01T03:00:00.000Z");

// Vencimiento de invitaciones: 7 días.
assert.equal(INVITE_DAYS, 7);
assert.equal(inviteExpiresAt(new Date("2026-12-02T00:00:00Z")), "2026-12-09T00:00:00.000Z");

// sanitizeMeta: solo escalares cortos; nada anidado ni textos largos; tamaño acotado.
const meta = sanitizeMeta({ ok: 1, text: "x".repeat(500), nested: { a: 1 }, list: [1, 2], flag: true, nan: NaN, nothing: null });
assert.deepEqual(Object.keys(meta).sort(), ["flag", "ok", "text"]);
assert.equal(meta.text.length, 120);
assert.deepEqual(sanitizeMeta(undefined), {});
const many = sanitizeMeta(Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`k${index}`, "y".repeat(120)])));
assert.ok(JSON.stringify(many).length <= 1500);

// buildActivityRecord: dueño que paga, actor, rol y límites; sin negocio o sin actor no hay registro.
const record = buildActivityRecord({ businessId: "biz", actorId: "member", userId: "owner", ownerUserId: "owner", role: "seller" }, "lead_search", { targetType: "batch", targetId: "b1", credits: 12, meta: { leads: 6 } });
assert.deepEqual(record, { business: "biz", actor: "member", owner: "owner", role: "seller", action: "lead_search", target_type: "batch", target_id: "b1", credits: 12, meta: { leads: 6 } });
const ownerRecord = buildActivityRecord({ businessId: "biz", userId: "owner" }, "business_switch");
assert.equal(ownerRecord.actor, "owner");
assert.equal(ownerRecord.owner, "owner");
assert.equal(ownerRecord.role, "owner");
assert.equal(ownerRecord.credits, 0);
assert.equal(buildActivityRecord({ businessId: "", actorId: "member" }, "lead_search"), null);
assert.equal(buildActivityRecord({ businessId: "biz" }, "lead_search"), null);
assert.equal(buildActivityRecord({ businessId: "biz", actorId: "a" }, "lead_search", { credits: Infinity }).credits, 0);
assert.equal(buildActivityRecord({ businessId: "biz", actorId: "a" }, "lead_search", { targetId: "z".repeat(200) }).target_id.length, 60);
assert.equal(new Set(TEAM_ACTIONS).size, TEAM_ACTIONS.length);

// Mails de invitación: nombres sin URLs, saltos de línea ni marcado, recortados.
assert.equal(cleanMailLabel("Acme\r\nBcc: x@y.z"), "Acme Bcc: x@y.z");
assert.equal(cleanMailLabel("Gana en https://evil.example/x ya"), "Gana en ya");
assert.equal(cleanMailLabel("<b>Acme</b> www.evil.com"), "b Acme /b");
assert.equal(cleanMailLabel("x".repeat(200)).length, 60);
assert.equal(cleanMailLabel(undefined), "");

console.log("teams selfcheck ok");
