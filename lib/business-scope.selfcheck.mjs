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

// Equipos: userId = dueño; admin ve todo el negocio (sin filtrar por user), seller solo los lotes que creó.
const M = "member00000aa00";
const admin = scopeFilters({ userId: U, businessId: B, actorId: M, role: "admin" });
assert.equal(admin.lead, `batch.business = "${B}"`);
assert.equal(admin.batch, `business = "${B}"`);
const seller = scopeFilters({ userId: U, businessId: B, actorId: M, role: "seller" });
assert.equal(seller.lead, `batch.business = "${B}" && batch.created_by = "${M}"`);
assert.equal(seller.batch, `business = "${B}" && created_by = "${M}"`);
assert.equal(seller.contact, `business = "${B}" && lead.batch.created_by = "${M}"`);
// El dueño (con o sin role explícito) conserva el filtro de siempre.
assert.deepEqual(scopeFilters({ userId: U, businessId: B, actorId: U, role: "owner" }), scoped);
// Dos vendedores del mismo negocio no comparten caché; admin y dueño sí (ven lo mismo).
assert.notEqual(scopeKey({ userId: U, businessId: B, actorId: M, role: "seller" }), scopeKey({ userId: U, businessId: B, actorId: "member00000bb00", role: "seller" }));
assert.equal(scopeKey({ userId: U, businessId: B, actorId: M, role: "admin" }), scopeKey({ userId: U, businessId: B }));
// El criterio local del scope coincide con can(role, "leads_all").
const { can } = await import("./teams.ts");
for (const role of ["owner", "admin", "seller"]) {
  const filters = scopeFilters({ userId: U, businessId: B, actorId: M, role });
  assert.equal(filters.batch.includes("created_by"), !can(role, "leads_all"), `leads_all vs scope for ${role}`);
}

console.log("business-scope selfcheck ok");
