// Run: node --experimental-strip-types lib/server/teams/activity.selfcheck.mjs
// createActivityLogger con la escritura inyectada: fire-and-forget (nunca lanza ni bloquea) y sin negocio no escribe.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../../", import.meta.url).href;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/server/pocketbase") return { url: "data:text/javascript," + encodeURIComponent("export async function pocketBaseFetch() { throw new Error('no network in selfcheck'); }"), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const { createActivityLogger } = await import(new URL("./activity.ts", import.meta.url).href);

const written = [];
const errors = [];
const originalError = console.error;
console.error = (...args) => errors.push(args.join(" "));

// Escribe el registro armado desde el scope (actor, dueño que paga, rol).
const log = createActivityLogger(async (record) => { written.push(record); });
log({ businessId: "biz", actorId: "member", userId: "owner", ownerUserId: "owner", role: "seller" }, "lead_search", { credits: 4, meta: { leads: 2 } });
await new Promise((resolve) => setImmediate(resolve));
assert.equal(written.length, 1);
assert.equal(written[0].actor, "member");
assert.equal(written[0].owner, "owner");
assert.equal(written[0].credits, 4);

// Sin negocio activo no hay nada que trazar: no llama a post.
log({ businessId: "", actorId: "member" }, "lead_search");
log({ businessId: "biz" }, "lead_search");
await new Promise((resolve) => setImmediate(resolve));
assert.equal(written.length, 1);

// Si post rechaza, no lanza ni deja una promesa sin atrapar: solo console.error.
const failing = createActivityLogger(async () => { throw new Error("pocketbase down"); });
assert.doesNotThrow(() => failing({ businessId: "biz", actorId: "a" }, "export_csv"));
await new Promise((resolve) => setImmediate(resolve));
assert.equal(errors.length, 1);
assert.match(errors[0], /team activity failed/);

// Si post lanza de forma síncrona tampoco rompe el request.
const throwing = createActivityLogger(() => { throw new Error("sync boom"); });
assert.doesNotThrow(() => throwing({ businessId: "biz", actorId: "a" }, "export_csv"));
assert.equal(errors.length, 2);

// No bloquea: devuelve antes de que post termine.
let finished = false;
const slow = createActivityLogger(() => new Promise((resolve) => setTimeout(() => { finished = true; resolve(); }, 20)));
slow({ businessId: "biz", actorId: "a" }, "export_csv");
assert.equal(finished, false);
await new Promise((resolve) => setTimeout(resolve, 40));
assert.equal(finished, true);

console.error = originalError;
console.log("team activity selfcheck ok");
