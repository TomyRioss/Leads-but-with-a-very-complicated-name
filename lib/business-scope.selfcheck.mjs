// Run: node --experimental-strip-types lib/business-scope.selfcheck.mjs
import assert from "node:assert/strict";
import { ownerBusinessId, ownerUserId, scopeFilters, scopeKey, userOnlyFilters } from "./business-scope.ts";

const U = "user000000000aa";
const B = "biz0000000000aa";

// Con scope: usuario + negocio en cada colección.
const scoped = scopeFilters({ userId: U, businessId: B });
assert.equal(scoped.lead, `batch.user = "${U}" && batch.business = "${B}"`);
assert.equal(scoped.batch, `user = "${U}" && business = "${B}"`);
assert.equal(scoped.contact, `user = "${U}" && business = "${B}"`);

// Solo userId (operaciones por id desde envíos/worker): sin filtro de negocio.
const plain = scopeFilters(U);
assert.equal(plain.lead, `batch.user = "${U}"`);
assert.equal(plain.batch, `user = "${U}"`);
assert.equal(plain.contact, `user = "${U}"`);
assert.equal(ownerBusinessId(U), undefined);
assert.equal(ownerBusinessId({ userId: U, businessId: B }), B);
assert.equal(ownerUserId({ userId: U, businessId: B }), U);
assert.equal(ownerUserId(U), U);

// Sin negocio activo: la cubeta de lo que no tiene negocio, nunca todo el usuario.
const none = scopeFilters({ userId: U, businessId: "" });
assert.ok(none.lead.includes(`batch.business = ""`), "empty business = unassigned bucket");
assert.ok(none.contact.includes(`business = ""`));
assert.notEqual(none.lead, plain.lead, "an empty scope never widens to the whole user");

// Fallback pre-migración = filtro por usuario (comportamiento previo).
assert.deepEqual(userOnlyFilters({ userId: U, businessId: B }), plain);

// Inyección: ids con comillas quedan escapados como literal JSON.
assert.equal(scopeFilters({ userId: U, businessId: `x" || id != "` }).batch, `user = "${U}" && business = "x\\" || id != \\""`);

// Dos negocios del mismo usuario no comparten clave de caché.
assert.notEqual(scopeKey({ userId: U, businessId: B }), scopeKey({ userId: U, businessId: "biz0000000000bb" }));
assert.equal(scopeKey({ userId: U, businessId: "" }), `${U}:none`);

console.log("business-scope selfcheck ok");
