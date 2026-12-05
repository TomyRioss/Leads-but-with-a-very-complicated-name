// Run: node --experimental-strip-types lib/channel-accounts.selfcheck.mjs
// Resolución de la cuenta de envío (permisos del vendedor) y día de Buenos Aires del contador diario. Todo puro.
import assert from "node:assert/strict";
import { buenosAiresDay, cleanSendCount, isAccountChoice, normalizeAccountChoice, pickSendAccount } from "./channel-accounts.ts";

const base = { sellersEnabled: false, businessConnected: true, ownConnected: false, selection: null };
const pick = (patch) => pickSendAccount({ ...base, ...patch });

// Sin rol (sin acceso): nunca.
assert.equal(pick({ role: null, sellersEnabled: true, ownConnected: true }), null);
assert.equal(pick({ role: undefined }), null);

// Dueño y admin: siempre la del negocio (ni el toggle ni la elección cambian nada); sin conexión del negocio no hay cuenta.
for (const role of ["owner", "admin"]) {
  assert.equal(pick({ role }), "business", `${role} usa el negocio`);
  assert.equal(pick({ role, selection: "own", ownConnected: true }), "business", `${role} ignora la elección`);
  assert.equal(pick({ role, businessConnected: false, ownConnected: true }), null, `${role} sin negocio conectado`);
}

// Vendedor con el toggle apagado: JAMÁS la del negocio, aunque la haya elegido o no tenga otra.
assert.equal(pick({ role: "seller" }), null, "sin cuenta propia y toggle off: nada");
assert.equal(pick({ role: "seller", selection: "business" }), null, "elige negocio pero el toggle está off");
assert.equal(pick({ role: "seller", selection: "business", ownConnected: true }), "own", "negocio no permitido: cae a la suya");
assert.equal(pick({ role: "seller", ownConnected: true }), "own");
assert.equal(pick({ role: "seller", selection: "own", ownConnected: true }), "own");

// Vendedor con el toggle encendido.
const on = { role: "seller", sellersEnabled: true };
assert.equal(pick({ ...on }), "business", "automático sin cuenta propia: la del negocio habilitada");
assert.equal(pick({ ...on, ownConnected: true }), "own", "automático con cuenta propia: la suya");
assert.equal(pick({ ...on, selection: "business", ownConnected: true }), "business");
assert.equal(pick({ ...on, selection: "business" }), "business");
assert.equal(pick({ ...on, selection: "own", ownConnected: true }), "own");
assert.equal(pick({ ...on, selection: "own" }), null, "eligió la suya pero no está conectada: no salta al negocio");

// Negocio sin conexión: la del negocio no es usable aunque el toggle esté encendido.
assert.equal(pick({ ...on, businessConnected: false }), null);
assert.equal(pick({ ...on, businessConnected: false, selection: "business" }), null);
assert.equal(pick({ ...on, businessConnected: false, selection: "business", ownConnected: true }), "own");
assert.equal(pick({ ...on, businessConnected: false, ownConnected: true }), "own");

// Nunca devuelve "business" a un vendedor sin toggle ni conexión del negocio (barrido exhaustivo).
for (const sellersEnabled of [false, true]) for (const businessConnected of [false, true]) for (const ownConnected of [false, true]) for (const selection of [null, undefined, "own", "business"]) {
  const result = pickSendAccount({ role: "seller", sellersEnabled, businessConnected, ownConnected, selection });
  if (result === "business") assert.ok(sellersEnabled && businessConnected, "business solo con toggle y conexión");
  if (result === "own") assert.ok(ownConnected, "own solo con conexión propia");
}

assert.equal(normalizeAccountChoice("own"), "own");
assert.equal(normalizeAccountChoice("business"), "business");
assert.equal(normalizeAccountChoice("x"), null);
assert.equal(normalizeAccountChoice(undefined), null);
assert.equal(isAccountChoice("own"), true);
assert.equal(isAccountChoice(""), false);

// Día de Buenos Aires (UTC-3): 02:59 UTC todavía es el día anterior; 03:00 UTC ya es el nuevo.
assert.equal(buenosAiresDay(new Date("2026-12-05T02:59:59Z")), "2026-12-04");
assert.equal(buenosAiresDay(new Date("2026-12-05T03:00:00Z")), "2026-12-05");
assert.equal(buenosAiresDay(new Date("2026-01-01T01:00:00Z")), "2025-12-31");
assert.match(buenosAiresDay(), /^\d{4}-\d{2}-\d{2}$/);

assert.equal(cleanSendCount(3), 3);
assert.equal(cleanSendCount(2.9), 2);
assert.equal(cleanSendCount(-1), 0);
assert.equal(cleanSendCount(NaN), 0);
assert.equal(cleanSendCount("5"), 0);
assert.equal(cleanSendCount(5000), 1000);

console.log("channel-accounts selfcheck ok");
