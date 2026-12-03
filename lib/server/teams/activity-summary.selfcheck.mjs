// Run: node --experimental-strip-types lib/server/teams/activity-summary.selfcheck.mjs
// Filtros, resumen por miembro y CSV de la actividad del equipo (puro).
import assert from "node:assert/strict";
import { activityCsv, csvCell, parseActivityFilters, summarizeRows } from "./activity-summary.ts";

const now = new Date("2026-12-02T12:00:00Z");

// Filtros: rango por defecto de 30 días, página 1.
const defaults = parseActivityFilters(new URLSearchParams(), now);
assert.deepEqual(defaults, { member: "", action: "", from: "2026-11-02T12:00:00.000Z", to: "2026-12-02T12:00:00.000Z", page: 1 });
const custom = parseActivityFilters(new URLSearchParams("member=abc123&action=lead_search&from=2026-11-20T00:00:00Z&to=2026-11-25T00:00:00Z&page=3"), now);
assert.deepEqual(custom, { member: "abc123", action: "lead_search", from: "2026-11-20T00:00:00.000Z", to: "2026-11-25T00:00:00.000Z", page: 3 });
// Rango máximo de 366 días: el "from" se recorta.
assert.equal(parseActivityFilters(new URLSearchParams("from=2020-01-01T00:00:00Z"), now).from, "2025-12-01T12:00:00.000Z");
// Valores inválidos.
for (const bad of ["page=0", "page=1.5", "page=x", "from=nope", "to=nope", "member=a%22b", "action=Lead-Search", "from=2026-12-05T00:00:00Z&to=2026-12-01T00:00:00Z"]) {
  assert.equal(parseActivityFilters(new URLSearchParams(bad), now), null, bad);
}

// Resumen: créditos netos (los reembolsos restan), búsquedas, leads, mensajes, última actividad; miembros sin actividad con ceros.
const summary = summarizeRows([
  { actor: "a", action: "lead_search", credits: 20, created: "2026-12-01T10:00:00Z", leads: 10 },
  { actor: "a", action: "people_search", credits: 6, created: "2026-12-02T09:00:00Z", leads: 3 },
  { actor: "a", action: "credits_refund", credits: 4, created: "2026-12-02T09:05:00Z", leads: 0 },
  { actor: "a", action: "message_sent_email", credits: 0, created: "2026-11-30T09:00:00Z", leads: 0 },
  { actor: "b", action: "message_sent_whatsapp", credits: 0, created: "2026-12-01T00:00:00Z", leads: 0 },
  { actor: "gone", action: "lead_search", credits: 2, created: "2026-11-05T00:00:00Z", leads: 1 },
], ["a", "b", "idle"]);
const byUser = Object.fromEntries(summary.map((entry) => [entry.userId, entry]));
assert.deepEqual(byUser.a, { userId: "a", credits: 22, searches: 2, leads: 13, messages: 1, lastActiveAt: "2026-12-02T09:05:00Z" });
assert.deepEqual(byUser.b, { userId: "b", credits: 0, searches: 0, leads: 0, messages: 1, lastActiveAt: "2026-12-01T00:00:00Z" });
assert.deepEqual(byUser.idle, { userId: "idle", credits: 0, searches: 0, leads: 0, messages: 0, lastActiveAt: "" });
assert.equal(byUser.gone.searches, 1, "quien actuó y ya no está en el equipo igual aparece");

// CSV: escapes y defensa contra fórmulas.
assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
assert.equal(csvCell("+1"), "'+1");
assert.equal(csvCell({ leads: 2 }), '"{""leads"":2}"');
assert.equal(csvCell(null), "");
const csv = activityCsv([{ id: "1", actor: { id: "a", name: "Ana", email: "ana@x.com", role: "seller" }, action: "lead_search", targetType: "batch", targetId: "b1", credits: 4, meta: { leads: 2 }, created: "2026-12-02T09:00:00Z" }]);
const lines = csv.replace("﻿", "").trim().split("\r\n");
assert.equal(lines[0], "created,actor_name,actor_email,role,action,target_type,target_id,credits,meta");
assert.equal(lines[1], '2026-12-02T09:00:00Z,Ana,ana@x.com,seller,lead_search,batch,b1,4,"{""leads"":2}"');

console.log("team activity summary selfcheck ok");
