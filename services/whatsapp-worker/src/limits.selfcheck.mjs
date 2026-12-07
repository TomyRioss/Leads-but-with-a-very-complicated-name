// Selfcheck sin red: node services/whatsapp-worker/src/limits.selfcheck.mjs
// El tope mensual no esta fijo en el worker: viene de la app (planes personalizados: 200, 501, 11029...). Sin tope conocido no se envia.
import assert from 'node:assert/strict';
import { LIMIT_MAX, monthlyRoom, parseMonthlyLimit } from './limits.mjs';

// Cualquier tope valido se acepta tal cual.
for (const n of [0, 100, 150, 200, 300, 501, 750, 11029, LIMIT_MAX]) {
  assert.deepEqual(parseMonthlyLimit(String(n)), { ok: true, value: n });
}
// Ausente = el worker conserva el ultimo que conocia.
assert.deepEqual(parseMonthlyLimit(null), { ok: true, value: null });
assert.deepEqual(parseMonthlyLimit(''), { ok: true, value: null });
// Invalido = 400 invalid_limit.
for (const bad of ['-1', '1.5', 'abc', '1e3', ' 5', '1000001', '99999999', '0x10']) {
  assert.equal(parseMonthlyLimit(bad).ok, false, bad);
}

// Lo que queda depende del tope de cada cuenta (no de un 500 fijo).
assert.equal(monthlyRoom(200, 0), 200);
assert.equal(monthlyRoom(200, 199), 1);
assert.equal(monthlyRoom(200, 200), 0);
assert.equal(monthlyRoom(501, 500), 1, 'el viejo tope fijo de 500 ya no corta');
assert.equal(monthlyRoom(750, 600), 150, 'Growth (750) ya no se corta a 500');
assert.equal(monthlyRoom(11029, 5000), 6029);
assert.equal(monthlyRoom(100, 150), 0, 'un plan que baja de tope deja de enviar');
// Falla seguro: sin tope conocido no queda cupo.
assert.equal(monthlyRoom(null, 0), 0);
assert.equal(monthlyRoom(undefined, 0), 0);
assert.equal(monthlyRoom(Number.NaN, 0), 0);

console.log('limits selfcheck OK');
