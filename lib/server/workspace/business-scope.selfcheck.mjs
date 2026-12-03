// Run: node --experimental-strip-types lib/server/workspace/business-scope.selfcheck.mjs
// Campañas y propuestas por negocio: listados filtrados por UN negocio, override validado, negocios borrados (active = false) ocultos.
// PocketBase es falso (en memoria): nada sale de este proceso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  "@/lib/server/user-profile": `export const getCommercialProfile = async () => ({ serviceOffering: "", commercialSectors: "" });`,
  "@/lib/workspace/business-prompt": `export const profileFromBusiness = (business, saved) => saved;`,
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function pocketBaseFetch(path, init = {}) {
      const state = globalThis.__scope;
      const [base, query = ""] = path.split("?");
      const params = new URLSearchParams(query);
      state.calls.push({ base, filter: params.get("filter") ?? "", method: init.method ?? "GET" });
      const userPrefix = "/api/collections/users/records/";
      if (base.startsWith(userPrefix)) {
        const id = decodeURIComponent(base.slice(userPrefix.length));
        const active = state.users[id] ?? "";
        const row = state.businesses[active];
        return { active_business: active, expand: row ? { active_business: { id: row.id, user: row.user, ...(row.active === undefined ? {} : { active: row.active }) } } : undefined };
      }
      const businessId = (params.get("filter") ?? "").match(/ id = "([^"]+)"/)?.[1];
      if (base === "/api/collections/businesses/records") {
        const owner = (params.get("filter") ?? "").match(/^user = "([^"]+)"/)?.[1];
        return { items: Object.values(state.businesses).filter((row) => row.user === owner && (!businessId || row.id === businessId)) };
      }
      if (base === "/api/collections/business_members/records") return { items: [] };
      const prefix = "/api/collections/businesses/records/";
      const byId = base.startsWith(prefix) && base.length > prefix.length ? [null, base.slice(prefix.length)] : null;
      if (byId) {
        const row = state.businesses[decodeURIComponent(byId[1])];
        if (!row) throw new PocketBaseRequestError("not found", 404);
        return row;
      }
      if (base === "/api/collections/sales_campaigns/records" && businessId) return { items: [{ id: businessId, business: state.campaignBusiness, name: "c", criteria: {}, examples: [], keywords: [], batches: [] }] };
      return { items: [] };
    }`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const U = "user00000000001";
const OTHER = "user00000000002";
const A = "bizA0000000001a";
const B = "bizB0000000001b";
const DEAD = "bizDead00000001";
const FOREIGN = "bizFor000000001";
const biz = (id, user, extra = {}) => ({ id, user, created: "2026-11-01 00:00:00.000Z", name: id, ...extra });
const state = globalThis.__scope = {
  users: { [U]: A },
  businesses: { [A]: biz(A, U), [B]: biz(B, U), [DEAD]: biz(DEAD, U, { active: false }), [FOREIGN]: biz(FOREIGN, OTHER) },
  calls: [],
};

const { resolveBusinessScope, resolveListBusiness } = await import("./active.ts");
const { listCampaigns, listProposals, listBusinesses, getBusiness, getCampaign } = await import("./repository.ts");
const { scopeFilters, userOnlyFilters, scopeKey } = await import("../../business-scope.ts");

// resolveBusinessScope: el activo verificado; ajeno, inexistente o borrado → "".
const ownerScope = (businessId) => ({ userId: U, ownerUserId: U, actorId: U, role: "owner", businessId });
assert.deepEqual(await resolveBusinessScope(U), ownerScope(A));
state.users[U] = FOREIGN;
assert.deepEqual(await resolveBusinessScope(U), ownerScope(""), "negocio ajeno");
state.users[U] = DEAD;
assert.deepEqual(await resolveBusinessScope(U), ownerScope(""), "negocio borrado");
state.users[U] = "";
assert.deepEqual(await resolveBusinessScope(U), ownerScope(""), "sin activo");
state.users[U] = A;

// Negocios borrados: fuera de listados y de getBusiness; el resto sigue.
assert.deepEqual((await listBusinesses(U)).map((item) => item.id).sort(), [A, B]);
assert.equal(await getBusiness(U, DEAD), null);
assert.equal((await getBusiness(U, B))?.id, B);
assert.equal(await getBusiness(U, FOREIGN), null);

// resolveListBusiness: sin override = el activo; override solo si es un negocio vivo propio.
assert.deepEqual(await resolveListBusiness(U), { businessId: A });
assert.deepEqual(await resolveListBusiness(U, null), { businessId: A });
assert.deepEqual(await resolveListBusiness(U, B), { businessId: B });
assert.deepEqual(await resolveListBusiness(U, DEAD), { invalid: true });
assert.deepEqual(await resolveListBusiness(U, FOREIGN), { invalid: true });
state.users[U] = "";
assert.deepEqual(await resolveListBusiness(U), { businessId: "" }, "sin activo: lista vacía");
state.users[U] = A;

// Los listados filtran SIEMPRE por un negocio; un id inválido o vacío no consulta nada.
state.calls = [];
await listCampaigns(U, A);
assert.ok(state.calls.some((call) => call.base === "/api/collections/sales_campaigns/records" && call.filter === `user = "${U}" && business = "${A}"`));
assert.ok(state.calls.some((call) => call.base === "/api/collections/proposals/records" && call.filter.startsWith(`user = "${U}" && business = "${A}"`)), "conteo de propuestas del mismo negocio");
state.calls = [];
assert.deepEqual(await listCampaigns(U, ""), []);
assert.deepEqual(await listProposals(U, { businessId: "" }), []);
assert.equal(state.calls.length, 0);
await listProposals(U, { businessId: B, campaignId: "camp00000000001" });
assert.equal(state.calls.at(-1).filter, `user = "${U}" && campaign = "camp00000000001" && business = "${B}"`);

// Detalle por id: la campaña de un negocio borrado no existe para el usuario; la de un negocio vivo sí.
state.campaignBusiness = DEAD;
assert.equal(await getCampaign(U, "camp00000000001"), null);
state.campaignBusiness = B;
assert.equal((await getCampaign(U, "camp00000000001"))?.businessId, B);

// Filtros de scope de Lead Suite: con negocio filtran por usuario Y negocio; solo userId = sin negocio; "" = lo sin negocio.
assert.deepEqual(scopeFilters({ userId: U, businessId: A }), {
  lead: `batch.user = "${U}" && batch.business = "${A}"`,
  batch: `user = "${U}" && business = "${A}"`,
  contact: `user = "${U}" && business = "${A}"`,
});
assert.equal(scopeFilters(U).lead, `batch.user = "${U}"`);
assert.equal(scopeFilters({ userId: U, businessId: "" }).batch, `user = "${U}" && business = ""`);
assert.equal(userOnlyFilters({ userId: U, businessId: A }).contact, `user = "${U}"`);
assert.equal(scopeKey({ userId: U, businessId: "" }), `${U}:none`);
// Ids hostiles quedan dentro del literal.
assert.equal(scopeFilters({ userId: U, businessId: 'x" || id != "' }).lead, `batch.user = "${U}" && batch.business = "x\\" || id != \\""`);

console.log("workspace business-scope selfcheck OK");
