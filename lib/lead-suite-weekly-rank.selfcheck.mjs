// Self-check del rango semanal: node --experimental-strip-types lib/lead-suite-weekly-rank.selfcheck.mjs
import assert from "node:assert/strict";
import {
  WEEKLY_RANKS, WEEKLY_RANK_MIN_SCORES, WEEK_MS, MIN_PROJECTION_ELAPSED_MS,
  activityFromMetrics, countdownParts, indexFromStoredRank, nextWeeklyReportAt, projectWeeklyActivity, storedRank, weeklyRankIndex, weeklyScore,
} from "./lead-suite-weekly-rank.ts";

const contactsOnly = (contacts) => ({ contacts, replies: 0, meetings: 0 });

// 7 rangos, de peor a mejor.
assert.equal(WEEKLY_RANKS.length, 7);
assert.equal(WEEKLY_RANK_MIN_SCORES.length, 7);

// Sin actividad no se rankea.
assert.equal(weeklyRankIndex({ contacts: 0, replies: 0, meetings: 0 }), null);

// Bordes de cada rango (último puntaje del rango y primero del siguiente), con puntaje = contactos.
const edges = [[1, 0], [9, 0], [10, 1], [24, 1], [25, 2], [49, 2], [50, 3], [99, 3], [100, 4], [199, 4], [200, 5], [349, 5], [350, 6], [10_000, 6]];
for (const [score, index] of edges) assert.equal(weeklyRankIndex(contactsOnly(score)), index, `score ${score} -> ${index}`);

// Pesos: respuesta = 5, reunión o venta = 15.
assert.equal(weeklyScore({ contacts: 10, replies: 2, meetings: 1 }), 35);
assert.equal(weeklyRankIndex({ contacts: 0, replies: 1, meetings: 0 }), 0); // solo una respuesta: rankea (Terribles)
assert.equal(weeklyRankIndex({ contacts: 20, replies: 1, meetings: 0 }), 2); // 25 -> Regulares
assert.equal(weeklyRankIndex({ contacts: 80, replies: 10, meetings: 4 }), 4); // 190 -> Muy buenos
assert.equal(weeklyRankIndex({ contacts: 80, replies: 10, meetings: 5 }), 5); // 205 -> Increíbles

// Actividad desde métricas: con repliesInRange se usa tal cual; sin él (reporte viejo) se estima con la tasa.
assert.deepEqual(activityFromMetrics({ contactsInRange: 7, leadsContactedInRange: 10, replyRate: 0.5, repliesInRange: 3, meetingsInRange: 1 }), { contacts: 7, replies: 3, meetings: 1 });
assert.deepEqual(activityFromMetrics({ contactsInRange: 7, leadsContactedInRange: 10, replyRate: 0.5 }), { contacts: 7, replies: 5, meetings: 0 });
assert.deepEqual(activityFromMetrics({ contactsInRange: 0, leadsContactedInRange: 0, replyRate: 0.9 }), { contacts: 0, replies: 0, meetings: 0 });

// Valor guardado: 0 = sin rango, 1..7 = índice + 1.
assert.equal(storedRank(null), 0);
assert.equal(storedRank(0), 1);
assert.equal(storedRank(6), 7);
for (const [stored, index] of [[0, null], [1, 0], [7, 6], [8, null], [1.5, null], ["3", null], [undefined, null]]) assert.equal(indexFromStoredRank(stored), index);

// Proyección lineal a 7 días.
const dayMs = 86_400_000;
assert.deepEqual(projectWeeklyActivity({ contacts: 10, replies: 2, meetings: 1 }, 3.5 * dayMs), { contacts: 20, replies: 4, meetings: 2 });
assert.deepEqual(projectWeeklyActivity(contactsOnly(3), 3_600_000), contactsOnly(21)); // el mínimo de 1 día evita inflar el lunes
assert.equal(MIN_PROJECTION_ELAPSED_MS, dayMs);
assert.deepEqual(projectWeeklyActivity(contactsOnly(30), WEEK_MS), contactsOnly(30));
assert.deepEqual(projectWeeklyActivity(contactsOnly(30), 2 * WEEK_MS), contactsOnly(30));
assert.deepEqual(projectWeeklyActivity(contactsOnly(3), Number.NaN), contactsOnly(21));

// Próximo reporte: lunes 12:00 UTC, estrictamente posterior a `now` (2026-11-30 es lunes).
const iso = (value) => new Date(nextWeeklyReportAt(new Date(value))).toISOString();
assert.equal(iso("2026-11-30T11:59:59.999Z"), "2026-11-30T12:00:00.000Z");
assert.equal(iso("2026-11-30T12:00:00.000Z"), "2026-12-07T12:00:00.000Z");
assert.equal(iso("2026-11-30T12:00:00.001Z"), "2026-12-07T12:00:00.000Z");
assert.equal(iso("2026-12-01T09:00:00.000Z"), "2026-12-07T12:00:00.000Z");
assert.equal(iso("2026-12-06T23:59:59.999Z"), "2026-12-07T12:00:00.000Z");
assert.equal(iso("2026-12-28T20:00:00.000Z"), "2027-01-04T12:00:00.000Z"); // cruce de año

// Cuenta regresiva.
assert.deepEqual(countdownParts(3 * dayMs + 5 * 3_600_000 + 59 * 60_000), { days: 3, hours: 5 });
assert.deepEqual(countdownParts(23 * 3_600_000), { days: 0, hours: 23 });
assert.deepEqual(countdownParts(0), { days: 0, hours: 0 });
assert.deepEqual(countdownParts(-5000), { days: 0, hours: 0 });

console.log("lead-suite-weekly-rank selfcheck OK");
