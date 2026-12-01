import assert from "node:assert/strict";
import {
  FEED_PAGE_SIZE, FEED_QUERY_MAX, compareFeed, createProposalFeed, cursorFilter, decodeCursor, encodeCursor, mergeFeed, normalizeQuery,
  proposalToFeedItem, proposalsFilter, scheduledFilter, scheduledSource, scheduledToFeedItem, searchFilter,
} from "./proposals-feed.ts";

const proposal = (id, created, extra = {}) => ({
  id, businessId: "b", campaignId: "c", leadId: "l", leadName: `Lead ${id}`, channel: "whatsapp", to: "+54911", subject: "", body: `hola ${id}`,
  status: "draft", error: "", sentAt: "", created, ...extra,
});
const scheduled = (id, created, extra = {}) => ({
  id, channel: "email", leadName: `Lead ${id}`, recipient: "a@b.com", subject: "Asunto", body: `cuerpo ${id}`,
  sendAt: "2026-12-01T10:00:00.000Z", status: "scheduled", error: "", sentAt: "", created, ...extra,
});

// 1. Mapping: date = created; scheduled email → gmail; source de borradores de Leadtita.
const pItem = proposalToFeedItem(proposal("p1", "2026-11-01T10:00:00.000Z", { sentAt: "2026-11-03T10:00:00.000Z", status: "sent" }));
assert.deepEqual([pItem.key, pItem.kind, pItem.source, pItem.date, pItem.sendAt], ["proposal:p1", "proposal", "proposal", "2026-11-01T10:00:00.000Z", ""]);
const botDraft = proposalToFeedItem(proposal("p9", "2026-11-01T10:00:00.000Z", { campaignId: "", source: "leadtita" }));
assert.deepEqual([botDraft.kind, botDraft.source], ["proposal", "leadtita"]);
assert.equal(proposalToFeedItem(proposal("p8", "2026-11-01T10:00:00.000Z", { source: "" })).source, "proposal");
const sItem = scheduledToFeedItem(scheduled("s1", "2026-11-05T10:00:00.000Z"));
assert.deepEqual([sItem.key, sItem.kind, sItem.source, sItem.channel, sItem.to, sItem.date], ["scheduled:s1", "scheduled", "leadtita", "gmail", "a@b.com", "2026-11-05T10:00:00.000Z"]);
assert.equal(scheduledToFeedItem(scheduled("s2", "2026-11-05T10:00:00.000Z", { channel: "whatsapp" })).channel, "whatsapp");

// 2. Orden: fecha desc, key desc; sin fecha al final; merge sin duplicados y con límite.
const a = { key: "proposal:a", date: "2026-11-02T00:00:00.000Z" };
const b = { key: "scheduled:b", date: "2026-11-02T00:00:00.000Z" };
const c = { key: "proposal:c", date: "" };
assert.ok(compareFeed(b, a) < 0, "misma fecha: key mayor primero");
assert.ok(compareFeed(c, a) > 0, "sin fecha al final");
assert.deepEqual(mergeFeed([[a, c], [b, a]], 10).map((item) => item.key), ["scheduled:b", "proposal:a", "proposal:c"]);
assert.equal(mergeFeed([[a, b, c]], 2).length, 2);

// 3. Cursor: ida y vuelta, y tokens inválidos rechazados.
const token = encodeCursor({ date: "2026-11-02T00:00:00.000Z", key: "proposal:abc123" });
assert.deepEqual(decodeCursor(token), { date: "2026-11-02T00:00:00.000Z", key: "proposal:abc123" });
for (const bad of ["", "nope", Buffer.from("{}").toString("base64url"), encodeCursor({ date: "ayer", key: "proposal:x" }), encodeCursor({ date: "2026-11-02T00:00:00.000Z", key: "user:x\" || 1=1" }), "x".repeat(300)]) {
  assert.equal(decodeCursor(bad), null, `cursor inválido: ${bad.slice(0, 20)}`);
}

// 4. Filtros PocketBase del cursor y de la búsqueda (escapados con quote).
const quote = (value) => JSON.stringify(value);
const toPb = (iso) => iso.replace("T", " ");
const cur = { date: "2026-11-02T00:00:00.000Z", key: "proposal:abc" };
assert.equal(cursorFilter("proposal", cur, quote, toPb), '(created < "2026-11-02 00:00:00.000Z" || (created = "2026-11-02 00:00:00.000Z" && id < "abc"))');
assert.equal(cursorFilter("scheduled", cur, quote, toPb), 'created < "2026-11-02 00:00:00.000Z"');
assert.equal(cursorFilter("proposal", { ...cur, key: "scheduled:zzz" }, quote, toPb), 'created <= "2026-11-02 00:00:00.000Z"');
assert.equal(searchFilter('ca"fé', ["lead_name", "body"], quote), '(lead_name ~ "ca fé" || body ~ "ca fé")', "searchFilter vuelve a normalizar");
assert.equal(normalizeQuery("  hola\u0000mundo  "), "hola mundo");
assert.equal(normalizeQuery("x".repeat(500)).length, FEED_QUERY_MAX);
assert.equal(normalizeQuery(null), "");
assert.equal(normalizeQuery("abc\\"), "abc");
assert.equal(normalizeQuery(`a"b'c\\d`), "a b c d");
assert.equal(normalizeQuery(`\\"'`), "");

// 4b. Inyección en q: el filtro real (mismo quote que mapping.ts = JSON.stringify) mantiene intacto el filtro de usuario.
// Lexer mínimo como el de PocketBase: un string va de comilla a comilla y NO interpreta "\\" (peor caso).
function literals(filter) {
  const found = [];
  let rest = filter;
  for (;;) {
    const open = rest.search(/["']/);
    if (open < 0) return { found, outside: filter.replace(/"[^"]*"|'[^']*'/g, "S") };
    const q = rest[open];
    const close = rest.indexOf(q, open + 1);
    assert.ok(close > open, `string sin cerrar en: ${filter}`);
    found.push(rest.slice(open + 1, close));
    rest = rest.slice(close + 1);
  }
}
const hostile = [
  "cafe\\",
  'cafe"',
  "cafe'",
  'x" || user != "otro',
  "x' && user != 'otro",
  'x\\" && user != "otro',
  '\\") || (user != "',
  '"" && user != ""',
];
for (const q of hostile) {
  for (const [name, build] of [["proposals", proposalsFilter], ["scheduled", scheduledFilter]]) {
    const filter = build("me1234567890abc", { q }, null, quote, toPb);
    assert.ok(filter.startsWith('user = "me1234567890abc" && ('), `${name}: el filtro de usuario va primero y entero (${q})`);
    assert.ok(!/[\\]/.test(filter), `${name}: sin barra invertida (${q})`);
    const { found, outside } = literals(filter);
    assert.equal(found[0], "me1234567890abc", `${name}: primer literal = usuario (${q})`);
    assert.ok(found.slice(1).every((value) => value === normalizeQuery(q)), `${name}: el resto de literales es el q normalizado (${q})`);
    // Fuera de los strings solo queda la estructura esperada: ningún "user" extra ni operadores inyectados.
    assert.equal((outside.match(/\buser\b/g) ?? []).length, 1, `${name}: un solo "user" fuera de strings (${q})`);
    assert.ok(/^user = S && \((\w+ ~ S)( \|\| \w+ ~ S)*\)$/.test(outside), `${name}: estructura intacta (${q}) → ${outside}`);
  }
}
// q que queda vacío tras normalizar: sin grupo de búsqueda.
assert.equal(proposalsFilter("me1234567890abc", { q: `\\"'` }, null, quote, toPb), 'user = "me1234567890abc"');

// 5. Fuentes falsas en memoria que respetan el contrato (filtro por usuario, búsqueda, cursor, límite, total).
function memorySource(kind, rowsByUser, toItem, { fails = false, optional = false, enabled = () => true } = {}) {
  const calls = [];
  return {
    calls,
    source: {
      kind, optional, enabled,
      async load(userId, opts, page) {
        calls.push({ userId, opts, page });
        if (fails) throw new TypeError("boom");
        let items = (rowsByUser[userId] ?? []).map(toItem);
        if (opts.q) items = items.filter((item) => `${item.leadName} ${item.body}`.toLowerCase().includes(opts.q.toLowerCase()));
        const total = items.length;
        items.sort(compareFeed);
        if (page.cursor) items = items.filter((item) => compareFeed(item, page.cursor) > 0);
        return { items: items.slice(0, page.limit), total };
      },
    },
  };
}

const day = (n) => new Date(Date.UTC(2026, 10, 1) + n * 3_600_000).toISOString();
const userProposals = Array.from({ length: 7 }, (_, i) => proposal(`p${i}`, day(i * 2)));
const userScheduled = Array.from({ length: 5 }, (_, i) => scheduled(`s${i}`, day(i * 2 + 1)));
const otherUser = { other: [proposal("x1", day(100))] };
const props = memorySource("proposal", { me: userProposals, ...otherUser }, proposalToFeedItem);
const sched = memorySource("scheduled", { me: userScheduled }, scheduledToFeedItem, { optional: true, enabled: (opts) => !opts.campaignId });
const feed = createProposalFeed([props.source, sched.source], 5);

// Recorre todas las páginas: cada ítem una vez, en orden, total real en la primera página.
const seen = [];
let cursor = null;
let pages = 0;
do {
  const page = await feed("me", {}, cursor);
  if (pages === 0) assert.equal(page.totalItems, 12, "totalItems = suma de orígenes");
  else assert.equal(page.totalItems, null, "totalItems solo en la primera página");
  assert.ok(page.items.length <= 5);
  seen.push(...page.items.map((item) => item.key));
  cursor = page.nextCursor ? decodeCursor(page.nextCursor) : null;
  pages += 1;
} while (cursor && pages < 10);
assert.equal(pages, 3);
assert.equal(seen.length, 12);
assert.equal(new Set(seen).size, 12, "sin repetidos entre páginas");
const expected = [...userProposals.map(proposalToFeedItem), ...userScheduled.map(scheduledToFeedItem)].sort(compareFeed).map((item) => item.key);
assert.deepEqual(seen, expected, "orden del feed a través de las páginas");
assert.deepEqual(seen.slice(0, 3), ["proposal:p6", "proposal:p5", "scheduled:s4"], "más nuevo primero, mezclando orígenes");
assert.ok(!seen.includes("proposal:x1"), "nunca ítems de otro usuario");
assert.ok(props.calls.every((call) => call.userId === "me"));
assert.ok(props.calls.every((call) => call.page.limit === 6), "cada origen trae pageSize+1");
assert.ok(props.calls[0].page.withTotal && !props.calls[1].page.withTotal, "cuenta solo en la primera página");

// Búsqueda: total y resultados de lo que coincide (aunque no esté cargado).
const searched = await feed("me", { q: "p6" });
assert.deepEqual(searched.items.map((item) => item.key), ["proposal:p6"]);
assert.equal(searched.totalItems, 1);
assert.equal(searched.nextCursor, null);

// Con filtro de campaña/negocio no se consultan los programados.
sched.calls.length = 0;
const filtered = await feed("me", { campaignId: "c" });
assert.equal(sched.calls.length, 0);
assert.equal(filtered.totalItems, 7);
assert.ok(filtered.items.every((item) => item.kind === "proposal"));

// Programados que fallan: el feed sigue con las propuestas; propuestas que fallan: el error sube.
const logs = [];
const original = console.error;
console.error = (...args) => logs.push(args);
try {
  const failing = memorySource("scheduled", {}, scheduledToFeedItem, { fails: true, optional: true });
  const partial = await createProposalFeed([props.source, failing.source], 5)("me", {});
  assert.equal(partial.items.length, 5);
  assert.equal(partial.totalItems, 7);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][1], "TypeError", "solo el nombre del error");
} finally {
  console.error = original;
}
const broken = memorySource("proposal", {}, proposalToFeedItem, { fails: true });
await assert.rejects(createProposalFeed([broken.source])("me", {}));

// Usuario sin datos: página vacía.
const empty = await feed("nadie", {});
assert.deepEqual([empty.items.length, empty.totalItems, empty.nextCursor], [0, 0, null]);

// Fuente real de programados: con negocio sí (se filtra por business); con campaña no; nunca se ejecuta su load acá.
assert.equal(scheduledSource.enabled({}), true);
assert.equal(scheduledSource.enabled({ businessId: "b" }), true);
assert.equal(scheduledSource.enabled({ businessId: "b", campaignId: "c" }), false);
// El negocio del feed entra al filtro de propuestas y de programados, siempre después del usuario; sin migración, el reintento sin business.
assert.equal(proposalsFilter("me1234567890abc", { businessId: "biz1" }, null, quote, toPb), 'user = "me1234567890abc" && business = "biz1"');
assert.equal(scheduledFilter("me1234567890abc", { businessId: "biz1" }, null, quote, toPb), 'user = "me1234567890abc" && business = "biz1"');
assert.equal(scheduledFilter("me1234567890abc", { businessId: "biz1" }, null, quote, toPb, false), 'user = "me1234567890abc"');
assert.equal(scheduledFilter("me1234567890abc", {}, null, quote, toPb), 'user = "me1234567890abc"');
// Un id de negocio hostil queda dentro de un literal: no agrega condiciones.
assert.equal(proposalsFilter("me1234567890abc", { businessId: 'x" || user != "o' }, null, quote, toPb), 'user = "me1234567890abc" && business = "x\\" || user != \\"o"');
assert.equal(FEED_PAGE_SIZE, 50);

console.log("proposals-feed selfcheck ok");
