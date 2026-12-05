// Run: node --experimental-strip-types lib/message-boxes.selfcheck.mjs
// Inbox / Outbox: permisos por rol, filtros de cuenta y canal, cursor, una conversación por lead (más reciente primero) y descarte de autorrespuestas.
import assert from "node:assert/strict";
import {
  BOX_PAGE_SIZE, accountClause, channelClause, cursorClause, decodeBoxCursor, encodeBoxCursor, mergePage, parseAccountFilter, parseChannelFilter,
  pickConversations, previewOf, resolveAccountAccess,
} from "./message-boxes.ts";

const quote = JSON.stringify;

// 1. Permisos: dueño y admin ven todo sin alternador; sin rol, nada.
for (const role of ["owner", "admin"]) {
  for (const requested of ["all", "own", "business"]) {
    assert.deepEqual(resolveAccountAccess({ role, sellerBusinessEnabled: false, requested }), { account: "all", options: ["all"] }, `${role} ${requested}`);
  }
}
assert.deepEqual(resolveAccountAccess({ role: null, sellerBusinessEnabled: true, requested: "all" }), { account: "own", options: [] });
assert.deepEqual(resolveAccountAccess({ role: undefined, sellerBusinessEnabled: true, requested: "business" }), { account: "own", options: [] });
// Vendedor sin cuenta del negocio habilitada: solo la suya, aunque pida "business" o "all".
for (const requested of ["all", "own", "business"]) {
  assert.deepEqual(resolveAccountAccess({ role: "seller", sellerBusinessEnabled: false, requested }), { account: "own", options: ["own"] }, `seller off ${requested}`);
}
// Vendedor con la cuenta del negocio habilitada: elige entre todas, la suya y la del negocio.
for (const requested of ["all", "own", "business"]) {
  assert.deepEqual(resolveAccountAccess({ role: "seller", sellerBusinessEnabled: true, requested }), { account: requested, options: ["all", "own", "business"] }, `seller on ${requested}`);
}

// 2. Filtros PocketBase: "own" siempre ata al que pregunta; "business" es todo lo que no es "own" (vacío = negocio); el vendedor nunca ve la personal de otro.
assert.equal(accountClause("own", "seller", "u1", quote), `(account = "own" && sender = "u1")`);
assert.equal(accountClause("business", "seller", "u1", quote), `account != "own"`);
assert.equal(accountClause("all", "seller", "u1", quote), `(account != "own" || sender = "u1")`);
assert.equal(accountClause("all", "owner", "o1", quote), "");
assert.equal(accountClause("all", "admin", "a1", quote), "");
assert.equal(accountClause("own", "owner", "o1", quote), `(account = "own" && sender = "o1")`);
// Un id con comillas no rompe el filtro.
assert.equal(accountClause("own", "seller", `x" || 1=1 || "`, quote), `(account = "own" && sender = "x\\" || 1=1 || \\"")`);
assert.equal(channelClause("all"), `(channel = "whatsapp" || channel = "email")`);
assert.equal(channelClause("email"), `channel = "email"`);
assert.equal(parseAccountFilter(null), "all");
assert.equal(parseAccountFilter("own"), "own");
assert.equal(parseAccountFilter("x"), null);
assert.equal(parseChannelFilter(""), "all");
assert.equal(parseChannelFilter("whatsapp"), "whatsapp");
assert.equal(parseChannelFilter("sms"), null);

// 3. Cursor: ida y vuelta, y se rechaza lo inválido.
const cursor = { at: "2026-12-01T10:00:00.000Z", id: "abc123def456ghi" };
assert.deepEqual(decodeBoxCursor(encodeBoxCursor(cursor)), cursor);
assert.equal(decodeBoxCursor("no-es-base64-json"), null);
assert.equal(decodeBoxCursor(Buffer.from(JSON.stringify({ a: "ayer", i: "abc" })).toString("base64url")), null);
assert.equal(decodeBoxCursor(Buffer.from(JSON.stringify({ a: cursor.at, i: "a b" })).toString("base64url")), null);
assert.equal(decodeBoxCursor("x".repeat(300)), null);
assert.equal(cursorClause(cursor, quote, (iso) => iso.replace("T", " ")), `(contacted_at < "2026-12-01 10:00:00.000Z" || (contacted_at = "2026-12-01 10:00:00.000Z" && id < "abc123def456ghi"))`);

// 4. Conversaciones: una por lead, la respuesta más reciente primero, sin autorrespuestas.
const reply = (id, leadId, contactedAt) => ({ id, leadId, contactedAt });
const rows = [
  reply("r1", "A", "2026-12-01T10:00:00.000Z"),
  reply("r2", "B", "2026-12-03T10:00:00.000Z"),
  reply("r3", "A", "2026-12-04T10:00:00.000Z"),
  reply("r4", "C", "2026-12-02T10:00:00.000Z"),
  reply("r5", "D", "2026-12-05T10:00:00.000Z"),
];
const all = pickConversations(rows, new Set(["r5"]), 25, 100);
assert.deepEqual(all.picked.map((row) => row.id), ["r3", "r2", "r4"], "D solo tenía una autorrespuesta: no aparece; A queda con su respuesta más nueva");
assert.equal(all.nextCursor, null, "se mostró todo y el escaneo no llegó al tope");
// Si la autorrespuesta es la más nueva de un lead con otra anterior, queda la anterior.
assert.deepEqual(pickConversations([reply("n1", "X", "2026-12-05T10:00:00.000Z"), reply("n2", "X", "2026-12-01T10:00:00.000Z")], new Set(["n1"]), 25, 100).picked.map((row) => row.id), ["n2"]);
// Empate de fecha: desempata por id descendente (estable).
assert.deepEqual(pickConversations([reply("a1", "P", "2026-12-01T10:00:00.000Z"), reply("b1", "Q", "2026-12-01T10:00:00.000Z")], new Set(), 25, 100).picked.map((row) => row.id), ["b1", "a1"]);
// Pagina: con más conversaciones que el límite, el cursor es la respuesta de la última mostrada.
const paged = pickConversations(rows, new Set(), 2, 100);
assert.deepEqual(paged.picked.map((row) => row.id), ["r5", "r3"]);
assert.deepEqual(paged.nextCursor, { at: "2026-12-04T10:00:00.000Z", id: "r3" });
// Escaneo al tope (hay más filas en la base): cursor en la fila más vieja escaneada.
const capped = pickConversations(rows, new Set(), 25, 5);
assert.deepEqual(capped.nextCursor, { at: "2026-12-01T10:00:00.000Z", id: "r1" });
assert.deepEqual(pickConversations([], new Set(), 25, 100), { picked: [], nextCursor: null });
assert.equal(BOX_PAGE_SIZE, 25);

// 5. Unir páginas: no repite, y gana la respuesta más reciente de cada lead; el resultado queda del más nuevo al más viejo.
const merged = mergePage([reply("r1", "A", "2026-12-04T10:00:00.000Z"), reply("r2", "B", "2026-12-03T10:00:00.000Z")], [reply("r0", "A", "2026-12-01T10:00:00.000Z"), reply("r9", "C", "2026-12-02T10:00:00.000Z")], (row) => row.leadId, (row) => row.contactedAt);
assert.deepEqual(merged.map((row) => row.id), ["r1", "r2", "r9"]);
const sent = mergePage([{ id: "m1", at: "2026-12-03T10:00:00.000Z" }], [{ id: "m1", at: "2026-12-03T10:00:00.000Z" }, { id: "m2", at: "2026-12-02T10:00:00.000Z" }], (m) => m.id, (m) => m.at);
assert.deepEqual(sent.map((m) => m.id), ["m1", "m2"]);

// 6. Vista previa: una línea y acotada.
assert.equal(previewOf("  hola\n\n  mundo  "), "hola mundo");
assert.equal(previewOf("a".repeat(200)).length, 140);
assert.ok(previewOf("a".repeat(200)).endsWith("…"));
assert.equal(previewOf(""), "");

console.log("message-boxes selfcheck OK");
