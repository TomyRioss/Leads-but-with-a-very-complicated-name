// Run: node --experimental-strip-types lib/teams-type-series.selfcheck.mjs
// Series por miembro×tipo del gráfico "Actividad por tipo" (puro, sin red).
import assert from "node:assert/strict";
import { buildTypeSeries, memberChartLabel, OTHERS_KEY } from "./teams-type-series.ts";

const TYPES = ["searches", "notes", "calls"];
const member = (userId, name, email, activity, patch = {}) => ({ userId, name, email, activity, searches: 0, notes: 0, calls: 0, ...patch });
const label = (type) => type.toUpperCase();

// Etiqueta: nombre si existe; si no, email truncado con elipsis.
assert.equal(memberChartLabel({ name: "Ana Pérez", email: "ana@example.com" }), "Ana Pérez");
assert.equal(memberChartLabel({ name: "", email: "ana@example.com" }), "ana@example.com");
assert.equal(memberChartLabel({ name: "", email: "vendedora.muy.larga@dominio.example.com" }), "vendedora.muy.lar…");

// 3 miembros: una serie por miembro (slot = posición en el equipo) y una fila por tipo con el conteo de cada uno.
const three = [member("a", "Ana", "a@x.com", 10, { searches: 4, notes: 6 }), member("l", "Leo", "l@x.com", 3, { calls: 3 }), member("o", "", "owner@x.com", 0)];
const result = buildTypeSeries(three, ["o", "a", "l"], TYPES, label, "Otros");
assert.deepEqual(result.series.map((s) => [s.key, s.slot, s.label]), [["o", 0, "owner@x.com"], ["a", 1, "Ana"], ["l", 2, "Leo"]]);
assert.deepEqual(result.rows.map((r) => r.name), ["SEARCHES", "NOTES", "CALLS"]);
assert.deepEqual(result.rows[0], { name: "SEARCHES", o: 0, a: 4, l: 0 });
assert.equal(result.rows[2].l, 3);

// Filtro de vendedor: un solo miembro conserva su color (slot por posición en el equipo, no por ranking).
const only = buildTypeSeries([three[1]], ["o", "a", "l"], TYPES, label, "Otros");
assert.deepEqual(only.series.map((s) => [s.key, s.slot]), [["l", 2]]);

// Más de 6 miembros: los 6 más activos tienen serie; el resto se suma en "Otros" y sus slots no chocan.
const many = Array.from({ length: 8 }, (_, i) => member(`u${i}`, `M${i}`, `m${i}@x.com`, i === 7 ? 99 : i, { calls: i === 7 ? 99 : i }));
const order = many.map((m) => m.userId);
const folded = buildTypeSeries(many, order, TYPES, label, "Otros");
assert.equal(folded.series.length, 7);
assert.equal(folded.series.at(-1).key, OTHERS_KEY);
const slots = folded.series.filter((s) => s.slot >= 0).map((s) => s.slot);
assert.equal(new Set(slots).size, 6);
assert.ok(slots.every((slot) => slot >= 0 && slot < 6));
assert.ok(folded.series.some((s) => s.key === "u7"), "el más activo entra aunque esté al final del equipo");
// u0 (0) y u1 (1) son los menos activos: van a "Otros" = 0 + 0 en calls.
assert.equal(folded.rows[2][OTHERS_KEY], 0 + 1);
// Total por tipo se conserva (series + otros = equipo).
const total = (row) => Object.entries(row).filter(([k]) => k !== "name").reduce((s, [, v]) => s + v, 0);
assert.equal(total(folded.rows[2]), many.reduce((s, m) => s + m.calls, 0));

// Sin miembros: sin series ni valores.
assert.deepEqual(buildTypeSeries([], [], TYPES, label, "Otros").series, []);

console.log("teams-type-series selfcheck OK");
