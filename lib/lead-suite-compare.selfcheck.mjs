// Self-check de la comparación semanal: node --experimental-strip-types lib/lead-suite-compare.selfcheck.mjs
import assert from "node:assert/strict";
import { compareBest, compareValues } from "./lead-suite-compare.ts";

assert.deepEqual(compareValues(0.5, null), { kind: "empty", reason: "noBaseline" });
assert.deepEqual(compareValues(null, 0.5), { kind: "empty", reason: "noCurrent" });
assert.deepEqual(compareValues(null, null), { kind: "empty", reason: "noBaseline" });
assert.deepEqual(compareValues(0.4, 0.4), { kind: "same" });
assert.deepEqual(compareValues(112, 100), { kind: "change", direction: "up", diff: 12, relative: 0.12, good: true });
assert.deepEqual(compareValues(88, 100), { kind: "change", direction: "down", diff: -12, relative: -0.12, good: false });
// Bajar es bueno (tiempo de respuesta, vencidos): el color se invierte, la flecha no.
assert.equal(compareValues(2, 4, true).good, true);
assert.equal(compareValues(2, 4, true).direction, "down");
assert.equal(compareValues(6, 4, true).good, false);
// Base 0: hay cambio absoluto pero no relativo.
assert.deepEqual(compareValues(3, 0), { kind: "change", direction: "up", diff: 3, relative: null, good: true });
assert.deepEqual(compareValues(0, 0), { kind: "same" });

assert.equal(compareBest("email", null), "noPrevious");
assert.equal(compareBest(null, "email"), "noCurrent");
assert.equal(compareBest(null, null), "noCurrent");
assert.equal(compareBest("email", "email"), "same");
assert.equal(compareBest(10, 15), "changed");
assert.equal(compareBest(0, 0), "same"); // la hora 0 es un valor válido

console.log("lead-suite-compare selfcheck OK");
