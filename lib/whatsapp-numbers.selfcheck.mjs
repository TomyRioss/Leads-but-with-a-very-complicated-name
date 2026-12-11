// Run: node --experimental-strip-types lib/whatsapp-numbers.selfcheck.mjs
import assert from "node:assert/strict";
import {
  LEGACY_NUMBER_ID, MAX_BUSINESS_NUMBERS, MAX_PERSONAL_NUMBERS, availableNumbers, canAddNumber, canManageNumber, displayPhone, effectiveDefaultId, newSessionId, orderCandidates, sessionIdForNew,
} from "./whatsapp-numbers.ts";

const biz = "b".repeat(15);
const other = "o".repeat(15);
const row = (id, kind, owner, business = biz) => ({ id, kind, ownerUserId: kind === "personal" ? owner : "", businessId: business, phone: "", label: "", sessionId: id.padEnd(15, "x") });
const rows = [row("nb1", "business"), row("nb2", "business"), row("pa", "personal", "admin"), row("ps", "personal", "seller"), row("po", "personal", "owner"), row("ob", "business", "", other)];
const viewer = (userId, role, sellersUseBusiness = false) => ({ userId, role, sellersUseBusiness });
const ids = (list) => list.map((item) => item.id);

// Disponibles: nunca un personal ajeno; el negocio ajeno tampoco; el vendedor solo con el toggle.
assert.deepEqual(ids(availableNumbers(rows, viewer("owner", "owner"), biz)), ["nb1", "nb2", "po"]);
assert.deepEqual(ids(availableNumbers(rows, viewer("admin", "admin"), biz)), ["nb1", "nb2", "pa"]);
assert.deepEqual(ids(availableNumbers(rows, viewer("seller", "seller", false), biz)), ["ps"]);
assert.deepEqual(ids(availableNumbers(rows, viewer("seller", "seller", true), biz)), ["nb1", "nb2", "ps"]);
assert.deepEqual(availableNumbers(rows, viewer("x", null), biz), []);
assert.deepEqual(availableNumbers(rows, viewer("seller", "seller", true), "z".repeat(15)).map((item) => item.id), ["ps"]);

// Orden de envío: predeterminado/elegido = estricto; sin elección, dueño/admin negocio primero y vendedor lo propio primero.
const ownerAvail = availableNumbers(rows, viewer("owner", "owner"), biz);
assert.deepEqual(orderCandidates(ownerAvail, { viewer: viewer("owner", "owner"), defaultId: "po" }), { candidates: [ownerAvail[2]], strict: true });
assert.deepEqual(ids(orderCandidates(ownerAvail, { viewer: viewer("owner", "owner") }).candidates), ["nb1", "nb2", "po"]);
assert.deepEqual(orderCandidates(ownerAvail, { viewer: viewer("owner", "owner"), preferredId: "ps" }), { candidates: [], strict: true }); // ajeno: nada
assert.deepEqual(ids(orderCandidates(ownerAvail, { viewer: viewer("owner", "owner"), defaultId: "ps" }).candidates), ["nb1", "nb2", "po"]); // predeterminado inválido: regla normal
const sellerAvail = availableNumbers(rows, viewer("seller", "seller", true), biz);
assert.deepEqual(ids(orderCandidates(sellerAvail, { viewer: viewer("seller", "seller", true) }).candidates), ["ps", "nb1", "nb2"]);
assert.deepEqual(ids(orderCandidates(sellerAvail, { viewer: viewer("seller", "seller", true), legacySelection: "own" }).candidates), ["ps"]);
assert.deepEqual(ids(orderCandidates(sellerAvail, { viewer: viewer("seller", "seller", true), legacySelection: "business" }).candidates), ["nb1", "nb2", "ps"]);
assert.equal(effectiveDefaultId(sellerAvail, { viewer: viewer("seller", "seller", true), defaultId: "nb2" }), "nb2");
assert.equal(effectiveDefaultId([], { viewer: viewer("seller", "seller") }), null);

// Altas: negocio solo dueño/admin y hasta el tope; personales de cada uno hasta el tope.
assert.equal(canAddNumber("business", rows, viewer("owner", "owner"), biz), true);
assert.equal(canAddNumber("business", rows, viewer("seller", "seller"), biz), false);
const full = Array.from({ length: MAX_BUSINESS_NUMBERS }, (_, index) => row(`n${index}`, "business"));
assert.equal(canAddNumber("business", full, viewer("owner", "owner"), biz), false);
const manyPersonal = Array.from({ length: MAX_PERSONAL_NUMBERS }, (_, index) => row(`p${index}`, "personal", "seller"));
assert.equal(canAddNumber("personal", manyPersonal, viewer("seller", "seller"), biz), false);
assert.equal(canAddNumber("personal", manyPersonal, viewer("admin", "admin"), biz), true);

// Administrar: el personal solo su dueño (ni el dueño del negocio); el de negocio, dueño y admin.
assert.equal(canManageNumber(row("ps", "personal", "seller"), { userId: "seller", role: "seller" }), true);
assert.equal(canManageNumber(row("ps", "personal", "seller"), { userId: "owner", role: "owner" }), false);
assert.equal(canManageNumber(row("nb1", "business"), { userId: "admin", role: "admin" }), true);
assert.equal(canManageNumber(row("nb1", "business"), { userId: "seller", role: "seller" }), false);

// Sesiones: la primera conserva la clave histórica (compatibilidad con lo ya vinculado), las siguientes son ids nuevos de 15 alfanuméricos.
const bytes = Uint8Array.from({ length: 15 }, (_, index) => index * 17);
assert.equal(sessionIdForNew(biz, new Set(), bytes), biz);
const next = sessionIdForNew(biz, new Set([biz]), bytes);
assert.notEqual(next, biz);
assert.match(next, /^[a-z0-9]{15}$/);
assert.equal(newSessionId(bytes).length, 15);
assert.equal(LEGACY_NUMBER_ID, "legacy");

// Teléfono: completo para quien administra, últimos 4 para el resto.
assert.equal(displayPhone("5491155550000", true), "5491155550000");
assert.equal(displayPhone("5491155550000", false), "•••• 0000");
assert.equal(displayPhone("", false), "");
console.log("whatsapp-numbers selfcheck ok");
