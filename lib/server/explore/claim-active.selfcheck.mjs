// Run: node lib/server/explore/claim-active.selfcheck.mjs
// /explorar en cuenta existente (ORQ-1-0194): el reclamo nuevo deja activo el negocio de la corrida aunque la cuenta
// ya tuviera otro; una corrida ya reclamada ("already") no cambia el negocio activo. PocketBase es falso: nada sale del proceso.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const stubs = {
  "server-only": "",
  // PocketBase en memoria: landing_runs (una corrida) y users.active_business.
  "@/lib/server/pocketbase": `
    export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; } }
    export async function createLeadRecords() { throw new Error("unexpected leads"); }
    export async function pocketBaseFetch(path, init = {}) {
      const db = globalThis.__claimCheck;
      const body = init.body ? JSON.parse(init.body) : {};
      if (path.startsWith("/api/collections/landing_runs/records?")) return { items: [{ ...db.run }] };
      if (path.startsWith("/api/collections/landing_runs/records/")) { Object.assign(db.run, body); return { ...db.run }; }
      const user = path.match(/^\\/api\\/collections\\/users\\/records\\/([^?]+)/);
      if (user) {
        if (init.method === "PATCH") db.users[decodeURIComponent(user[1])] = body.active_business;
        return { active_business: db.users[decodeURIComponent(user[1])] ?? "" };
      }
      throw new Error("unexpected pocketbase call " + path);
    }`,
  "@/lib/server/workspace/repository": `
    const db = () => globalThis.__claimCheck;
    export async function getBusiness(userId, id) { return db().businesses[id] === userId ? { id } : null; }
    export async function createBusinessForRun(record) { db().businesses[db().newBusiness] = record.user; return db().newBusiness; }
    export async function findBusinessIdForRun() { return db().newBusiness; }
    export async function createCampaign() { db().campaigns += 1; return "camp00000000001"; }
    export async function createProposal() { return "prop00000000001"; }
    export async function listProposals() { return []; }
    export async function patchProposal() {}
    export async function createBusiness() { throw new Error("unexpected create"); }
    export async function listBusinesses() { return []; }
    export async function listOwnedBusinesses() { return []; }`,
  "@/lib/server/workspace/mapping": `
    export const isRecordId = (value) => typeof value === "string" && /^[a-z0-9]{15}$/i.test(value);
    export const businessRecord = (user, landingRun) => ({ user, landing_run: landingRun });
    export const campaignRecord = (user, business, campaign) => ({ user, business, name: campaign.name });
    export const proposalRecord = () => ({});
    export const bodyLimit = () => 1000;`,
  "@/lib/server/user-profile": `export const getCommercialProfile = async () => ({ serviceOffering: "", commercialSectors: "" });`,
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const OWNER = "owner0000000001";
const OLD = "bizOld000000001";
const NEW = "bizNew000000001";
const state = globalThis.__claimCheck = {
  users: { [OWNER]: OLD },
  businesses: { [OLD]: OWNER },
  newBusiness: NEW,
  campaigns: 0,
  run: {
    id: "run000000000001",
    input: {},
    campaign_id: "c1",
    product: { name: "Pan casero" },
    campaigns: [{ id: "c1", name: "Uno", keywords: [] }, { id: "c2", name: "Dos", keywords: [] }],
    proposals: [],
    leads: [],
  },
};

const { claimRun } = await import("./store.ts");

// Cuenta existente con otro negocio activo: el reclamo nuevo deja activo el negocio de la corrida y crea todas las campañas.
assert.equal(await claimRun("token", OWNER), "claimed");
assert.equal(state.users[OWNER], NEW);
assert.equal(state.campaigns, 2);

// Corrida ya reclamada: el usuario volvió a su negocio anterior y un reclamo repetido no lo pisa.
state.users[OWNER] = OLD;
assert.equal(await claimRun("token", OWNER), "already");
assert.equal(state.users[OWNER], OLD);
assert.equal(state.campaigns, 2);

console.log("claim-active selfcheck ok");
