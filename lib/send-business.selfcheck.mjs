// Run: node --experimental-strip-types lib/send-business.selfcheck.mjs
// Negocio de envío: registro → lote del lead → "" (comportamiento actual). Nunca el negocio activo del momento.
import assert from "node:assert/strict";
import { cleanBusinessId, contactBusiness, groupByBusiness, resolveSendBusiness } from "./send-business.ts";

const A = "bizA00000000001";
const B = "bizB00000000001";

assert.equal(cleanBusinessId(A), A);
for (const bad of ["", "corto", "con espacios 123", "x".repeat(16), null, undefined, 42, {}]) assert.equal(cleanBusinessId(bad), "");

assert.equal(resolveSendBusiness(A, B), A, "el registro gana sobre el lote");
assert.equal(resolveSendBusiness("", B), B, "sin negocio en el registro: el del lote");
assert.equal(resolveSendBusiness(undefined, B), B);
assert.equal(resolveSendBusiness(null, undefined), "", "sin datos: comportamiento actual");
assert.equal(resolveSendBusiness("basura", B), B, "un id inválido no se usa");

const viaBatch = (business) => ({ expand: { lead: { expand: { batch: { business } } } } });
assert.equal(contactBusiness({ business: A, ...viaBatch(B) }), A);
assert.equal(contactBusiness({ business: "", ...viaBatch(B) }), B);
assert.equal(contactBusiness({}), "");
assert.equal(contactBusiness({ expand: { lead: {} } }), "");

const rows = [
  { id: 1, business: A },
  { id: 2, ...viaBatch(B) },
  { id: 3 },
  { id: 4, business: A },
  { id: 5, business: "", ...viaBatch(B) },
];
const groups = groupByBusiness(rows);
assert.deepEqual([...groups.keys()], [A, B, ""], "orden de aparición conservado");
assert.deepEqual(groups.get(A).map((r) => r.id), [1, 4]);
assert.deepEqual(groups.get(B).map((r) => r.id), [2, 5]);
assert.deepEqual(groups.get("").map((r) => r.id), [3]);
assert.equal(groupByBusiness([]).size, 0);

console.log("send-business selfcheck ok");
