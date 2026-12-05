// Run: node --experimental-strip-types lib/server/explore/guard.selfcheck.mjs
// Tope persistente de ediciones del paso 1 por corrida: el contador vive en el JSON `product` y no se muestra al navegador.
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier === "@/lib/server/explore/store") return { url: ${JSON.stringify(stub("export const countRunsByIp = async () => 0, countRunsByOwner = async () => 0, hashIp = (ip) => ip;"))}, shortCircuit: true };
  if (specifier === "@/lib/server/explore/ai") return { url: ${JSON.stringify(stub("export const hostOf = (host) => host;"))}, shortCircuit: true };
  if (specifier === "@/lib/server/rate-limit") return { url: ${JSON.stringify(stub("export const clientIp = () => 'ip'; export const rateLimited = () => false;"))}, shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { EXPLORE_MAX_EDITS_PER_RUN, editLimitReached, editsUsed, withEditCounted, withoutEditCount } = await import("./guard.ts");

assert.equal(EXPLORE_MAX_EDITS_PER_RUN, 3);
const product = { name: "Loruppa", domain: "", summary: "x", location: "Chile", country: "Chile" };
assert.equal(editsUsed(product), 0);
assert.equal(editsUsed(null), 0);
for (const bad of [-1, 1.5, "2", NaN, null]) assert.equal(editsUsed({ ...product, editCount: bad }), 0); // contador inválido = sin ediciones

let current = product;
for (let used = 0; used < EXPLORE_MAX_EDITS_PER_RUN; used++) {
  assert.equal(editLimitReached(current), false, `edit ${used + 1} allowed`);
  current = withEditCounted(current);
  assert.equal(editsUsed(current), used + 1);
}
assert.equal(editLimitReached(current), true); // la 4.ª edición se rechaza
assert.equal(withEditCounted(product).editCount, 1);
assert.equal(product.editCount, undefined); // no muta el original
assert.deepEqual(withoutEditCount(current), product); // el navegador no ve el contador
console.log("explore guard selfcheck ok");
