// Run: node --experimental-strip-types lib/server/scheduled-messages.selfcheck.mjs
// parseSendAt: "Programar" only accepts dates 30 s to 90 days ahead.
import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(new URL("../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;
const hooks = `export async function resolve(specifier, context, next) {
  // PocketBase stubbed: this check never touches the database.
  if (specifier === "@/lib/server/pocketbase") return { url: "data:text/javascript," + encodeURIComponent("const no = async () => { throw new Error('no db in selfcheck'); }; export class PocketBaseRequestError extends Error {} export class PocketBaseAuthError extends Error {} export const isPocketBaseConfigured = () => false; export const pocketBaseFetch = no, pocketBasePublicFetch = no, createLeadRecords = no;"), shortCircuit: true };
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { parseSendAt } = await import("./scheduled-messages.ts");

const now = Date.UTC(2026, 10, 16, 12, 0, 0);
const at = (ms) => new Date(now + ms).toISOString();
assert.equal(parseSendAt(at(2 * 60 * 60_000), now), at(2 * 60 * 60_000));
assert.equal(parseSendAt("2026-11-16T11:00:00-03:00", now), "2026-11-16T14:00:00.000Z"); // offsets normalized to UTC
assert.equal(parseSendAt(at(10_000), now), null); // too soon
assert.equal(parseSendAt(at(-60_000), now), null); // past
assert.equal(parseSendAt(at(91 * 24 * 60 * 60_000), now), null); // beyond 90 days
for (const bad of ["", "mañana", 123, null, undefined, "x".repeat(41)]) assert.equal(parseSendAt(bad, now), null);
console.log("scheduled-messages selfcheck ok");

// dispatchDue picking: una cuenta de Gmail con muchos vencidos no tapa la página de las demás.
const { collectDue } = await import("./scheduled-messages.ts");
const mail = (id, user, business = "bus000000000001") => ({ id, channel: "email", user, business });
const wa = (id, user) => ({ id, channel: "whatsapp", user, business: "bus000000000001" });
const pagesOf = (rows, size) => async (page) => rows.slice((page - 1) * size, page * size);

const heavy = Array.from({ length: 120 }, (_, i) => mail(`h${i}`, "u1")); // 120 vencidos de la misma cuenta, los más viejos
const others = [mail("o1", "u2"), mail("o2", "u3"), wa("w1", "u1"), mail("o3", "u1", "bus000000000002")];
const rows = [...heavy, ...others];
const first = await collectDue(pagesOf(rows, 50), 50, 20);
assert.deepEqual(first.picked.map((r) => r.id), ["h0", "o1", "o2", "w1", "o3"]); // una por cuenta + WhatsApp, aunque estén en la página 3
assert.equal(first.deferred, 119);
// Tope de elegibles: 60 cuentas distintas -> 50.
const many = await collectDue(pagesOf(Array.from({ length: 60 }, (_, i) => mail(`m${i}`, `u${i}`)), 50), 50, 20);
assert.equal(many.picked.length, 50);
// Tope de páginas: nunca lee más de maxPages.
let reads = 0;
await collectDue(async () => { reads++; return Array.from({ length: 50 }, (_, i) => mail(`x${i}`, "same")); }, 50, 3);
assert.equal(reads, 3);
// Sin vencidos: una lectura.
assert.equal((await collectDue(pagesOf([], 50), 50, 20)).picked.length, 0);
console.log("scheduled-messages dispatch picking ok");
