// Run: node --experimental-strip-types lib/teams-metrics.selfcheck.mjs
// Agregación y ranking de las métricas de Equipos (puro, sin red).
import assert from "node:assert/strict";
import { buildFunnel, buildTeamMetrics, dayKey, median, parseMetricsParams, rankTop } from "./teams-metrics.ts";

// parseMetricsParams: 30 por defecto, solo 7/30/90, member = id.
assert.deepEqual(parseMetricsParams(new URLSearchParams("")), { days: 30, member: "" });
assert.deepEqual(parseMetricsParams(new URLSearchParams("days=7&member=abc123")), { days: 7, member: "abc123" });
assert.equal(parseMetricsParams(new URLSearchParams("days=15")), null);
assert.equal(parseMetricsParams(new URLSearchParams("member=a b")), null);
assert.equal(parseMetricsParams(new URLSearchParams('member="x"')), null);

// median / dayKey (hora de Buenos Aires: 02:00Z sigue siendo el día anterior).
assert.equal(median([]), null);
assert.equal(median([3, 1, 2]), 2);
assert.equal(median([1, 2, 3, 4]), 2.5);
assert.equal(dayKey(Date.parse("2026-12-02T02:00:00.000Z")), "2026-12-01");
assert.equal(dayKey(Date.parse("2026-12-02T03:00:00.000Z")), "2026-12-02");

// rankTop: sin ceros, empates comparten posición, máximo posición 5, desempate por nombre.
const r = rankTop([
  { userId: "a", name: "Ana", value: 10 }, { userId: "b", name: "Beto", value: 10 }, { userId: "c", name: "Cris", value: 7 },
  { userId: "d", name: "Dani", value: 0 }, { userId: "e", name: "Eva", value: 5 }, { userId: "f", name: "Fer", value: 4 }, { userId: "g", name: "Gus", value: 3 }, { userId: "h", name: "Hugo", value: 2 },
]);
assert.deepEqual(r.map((e) => [e.position, e.userId]), [[1, "a"], [1, "b"], [3, "c"], [4, "e"], [5, "f"]]);
assert.deepEqual(rankTop([{ userId: "a", name: "A", value: 0 }]), []);
assert.deepEqual(rankTop([{ userId: "a", name: "A", value: 1 }, { userId: "b", name: "B", value: 1 }, { userId: "c", name: "C", value: 1 }, { userId: "d", name: "D", value: 1 }, { userId: "e", name: "E", value: 1 }, { userId: "f", name: "F", value: 1 }]).length, 6);

// buildFunnel: etapas alcanzadas (lost cuenta como contactado) y % contra el paso anterior.
const funnel = buildFunnel({ not_contacted: 4, contacted: 3, replied: 1, meeting: 1, won: 1, lost: 0 });
assert.deepEqual(funnel.map((s) => [s.stage, s.count, s.rate]), [["assigned", 10, null], ["contacted", 6, 60], ["replied", 3, 50], ["meeting", 2, 66.7], ["won", 1, 50]]);
assert.deepEqual(buildFunnel({ not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 0 }).map((s) => s.rate), [null, null, null, null, null]);
assert.equal(buildFunnel({ not_contacted: 0, contacted: 0, replied: 0, meeting: 0, won: 0, lost: 2 })[1].count, 2);

// buildTeamMetrics: un escenario completo.
const now = new Date("2026-12-04T15:00:00.000Z");
const members = [
  { userId: "u1", name: "Ana", email: "ana@x.com", role: "seller" },
  { userId: "u2", name: "Leo", email: "leo@x.com", role: "admin" },
  { userId: "u3", name: "", email: "idle@x.com", role: "seller" },
];
const ev = (actor, action, created, targetId = "", meta = {}) => ({ actor, action, created, targetId, meta });
const events = [
  ev("u1", "lead_search", "2026-12-01T10:00:00.000Z", "b1"),
  ev("u1", "lead_status_change", "2026-12-02T12:00:00.000Z", "l1", { from: "not_contacted", to: "contacted" }),
  ev("u1", "lead_status_change", "2026-12-03T12:00:00.000Z", "l1", { from: "contacted", to: "replied" }), // 24 h después del primer contacto
  ev("u1", "lead_status_change", "2026-12-03T13:00:00.000Z", "l1", { from: "replied", to: "meeting" }), // mismo lead: no suma otro contestado
  ev("u1", "lead_status_change", "2026-12-03T14:00:00.000Z", "l2", { from: "contacted", to: "lost" }), // lost no suma progreso
  ev("u1", "lead_contact_note", "2026-12-03T15:00:00.000Z", "l1", { channel: "phone", status: "replied" }),
  ev("u1", "lead_contact_note", "2026-12-03T15:10:00.000Z", "l1", { channel: "email", status: "replied" }),
  ev("u1", "message_sent_whatsapp", "2026-12-03T16:00:00.000Z", "", { count: 4 }),
  ev("u1", "message_sent_email", "2026-12-03T16:30:00.000Z", "l1", {}),
  ev("u1", "message_scheduled", "2026-12-03T17:00:00.000Z", "l1", { count: 2 }),
  ev("u1", "message_scheduled", "2026-12-03T17:05:00.000Z", "l1", { cancelled: true }),
  ev("u2", "lead_status_change", "2026-12-02T09:00:00.000Z", "l3", { from: "not_contacted", to: "replied" }), // salto de 2 etapas
  ev("u2", "lead_status_change", "2026-12-03T09:00:00.000Z", "l3", { from: "replied", to: "won" }),
  ev("u2", "export_csv", "2026-12-03T09:30:00.000Z", "", {}), // no es trabajo
  ev("u2", "member_updated", "2026-12-03T09:40:00.000Z", "", {}), // no es trabajo
  ev("u1", "lead_search", "2026-08-01T10:00:00.000Z", "b0"), // fuera del rango
  ev("zz", "lead_search", "2026-12-04T10:00:00.000Z", "b9"), // ya no figura en el equipo
];
const batches = [
  { id: "b1", createdBy: "u1", resultCount: 20, createdAt: "2026-12-01T10:00:00.000Z" },
  { id: "b2", createdBy: "u2", resultCount: 10, createdAt: "2026-12-03T10:00:00.000Z" },
  { id: "b9", createdBy: "zz", resultCount: 5, createdAt: "2026-12-04T10:00:00.000Z" },
];
const leads = [
  { id: "l1", batch: "b1", status: "meeting", createdAt: "2026-12-01T12:00:00.000Z" }, // creado 24 h antes de su primer contacto
  { id: "l2", batch: "b1", status: "lost", createdAt: "2026-12-01T12:00:00.000Z" },
  { id: "l4", batch: "b1", status: "", createdAt: "2026-12-01T12:00:00.000Z" },
  { id: "l3", batch: "b2", status: "won", createdAt: "2026-12-01T12:00:00.000Z" },
];
const result = buildTeamMetrics({ members, events, batches, leads, now, days: 7 });
const by = (id) => result.members.find((m) => m.userId === id);

const ana = by("u1");
assert.equal(ana.leads, 20);
assert.equal(ana.batches, 1);
assert.equal(ana.activity, 11); // todo menos nada: 1 búsqueda + 4 estados + 2 notas + 2 mensajes + 2 programados
assert.equal(ana.searches, 1);
assert.equal(ana.statusChanges, 4);
assert.equal(ana.calls, 1);
assert.equal(ana.notes, 1);
assert.equal(ana.whatsapp, 4);
assert.equal(ana.emails, 1);
assert.equal(ana.scheduled, 2);
assert.equal(ana.answered, 1);
assert.equal(ana.progress, 1 + 1 + 1); // contacted(+1) replied(+1) meeting(+1); lost no suma
assert.deepEqual(ana.stageEntries, { contacted: 1, replied: 1, meeting: 1, won: 0, lost: 1 });
assert.deepEqual(ana.statuses, { not_contacted: 1, contacted: 0, replied: 0, meeting: 1, won: 0, lost: 1 });
assert.equal(ana.funnel[0].count, 3);
assert.equal(ana.firstContactHours, 24); // l1: creado 12-01 12:00, contactado 12-02 12:00
assert.equal(ana.replyHours, 24); // contacto 12-02 12:00 -> respuesta 12-03 12:00

const leo = by("u2");
assert.equal(leo.activity, 2); // export_csv y member_updated no cuentan
assert.equal(leo.progress, 2 + 2); // not_contacted->replied (+2), replied->won (+2)
assert.equal(leo.answered, 1);
assert.equal(leo.leads, 10);
assert.equal(leo.replyHours, null);

const idle = by("u3");
assert.equal(idle.activity, 0);
assert.equal(idle.leads, 0);
assert.equal(idle.funnel[0].count, 0);

// Quien actuó pero no está en el equipo aparece con sus números.
const gone = by("zz");
assert.equal(gone.name, "");
assert.equal(gone.activity, 1);
assert.equal(gone.leads, 5);

// Totales del equipo: suma de todos; contestados distintos (l1 y l3).
assert.equal(result.team.leads, 35);
assert.equal(result.team.activity, 11 + 2 + 1);
assert.equal(result.team.answered, 2);
assert.equal(result.team.statuses.won, 1);
assert.equal(result.team.funnel[0].count, 4);
assert.equal(result.team.replyHours, 24);

// Serie diaria: 7 días completos terminando hoy (hora de Buenos Aires).
assert.equal(result.series.length, 7);
assert.equal(result.series.at(-1).day, "2026-12-04");
assert.equal(result.series[0].day, "2026-11-28");
const day3 = result.series.find((p) => p.day === "2026-12-03");
assert.equal(day3.messages, 5);
assert.equal(day3.leads, 10);
assert.equal(result.series.find((p) => p.day === "2026-12-01").leads, 20);
assert.equal(result.series.reduce((sum, p) => sum + p.activity, 0), result.team.activity);
assert.equal(result.series.reduce((sum, p) => sum + p.progress, 0), result.team.progress);

// Rankings: solo valores > 0, orden descendente y desempate estable.
assert.deepEqual(result.rankings.leads.map((e) => [e.position, e.userId, e.value]), [[1, "u1", 20], [2, "u2", 10], [3, "zz", 5]]);
assert.deepEqual(result.rankings.activity.map((e) => e.userId), ["u1", "u2", "zz"]);
assert.deepEqual(result.rankings.progress.map((e) => [e.userId, e.value]), [["u2", 4], ["u1", 3]]);
assert.deepEqual(result.rankings.answered.map((e) => [e.position, e.userId]), [[1, "u1"], [1, "u2"]]);
assert.ok(!result.rankings.leads.some((e) => e.userId === "u3"));

// Sin datos: todo en cero y rankings vacíos.
const empty = buildTeamMetrics({ members, events: [], batches: [], leads: [], now, days: 30 });
assert.equal(empty.series.length, 30);
assert.equal(empty.team.activity, 0);
assert.equal(empty.team.firstContactHours, null);
assert.deepEqual(empty.rankings, { leads: [], activity: [], answered: [], progress: [] });

console.log("teams-metrics selfcheck OK");
