// Run: node --experimental-strip-types lib/server/send-caps.selfcheck.mjs
// Contadores y topes de envío (lib/server/send-caps.ts) contra una PocketBase en memoria:
//  - "enviado hoy" por número / cuenta Gmail sumando a todos los vendedores (3 vendedores x 10 = 30),
//  - tope diario por número, topes diario y mensual por vendedor, error claro (código del tope),
//  - reservas simultáneas (nunca se pasan del tope), devolución con settle, migración sin aplicar.
import assert from "node:assert/strict";
import { register } from "node:module";

const stub = `
export class PocketBaseRequestError extends Error { constructor(message, status) { super(message); this.status = status; this.detail = message; } }
const db = globalThis.__capsDb = { counters: [], businesses: {}, members: [], seq: 0, missingCounters: false, calls: 0 };
const tick = () => new Promise((resolve) => setImmediate(resolve));
function matches(row, filter) {
  return filter.split(" && ").every((part) => {
    const m = /^(\\w+) (=|>=) "([^"]*)"$/.exec(part.trim());
    if (!m) { const t = /^(\\w+) = (true|false)$/.exec(part.trim()); if (t) return String(row[t[1]] !== false) === t[2]; throw new Error("filter " + part); }
    const [, field, op, value] = m;
    return op === "=" ? String(row[field] ?? "") === value : String(row[field] ?? "") >= value;
  });
}
export async function pocketBaseFetch(path, init = {}) {
  db.calls++;
  await tick();
  const method = init.method ?? "GET";
  const [base, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  if (base === "/api/collections/send_counters/records" || base.startsWith("/api/collections/send_counters/records/")) {
    if (db.missingCounters) throw new PocketBaseRequestError("missing", 404);
    if (method === "GET") {
      const items = db.counters.filter((row) => matches(row, params.get("filter")));
      const page = Number(params.get("page") ?? 1), per = Number(params.get("perPage"));
      return { items: items.slice((page - 1) * per, page * per).map((row) => ({ ...row })) };
    }
    if (method === "POST") {
      const body = JSON.parse(init.body);
      const key = (row) => ["business", "account", "channel", "sender", "day"].map((f) => row[f]).join("|");
      if (db.counters.some((row) => key(row) === key(body))) throw new PocketBaseRequestError("unique", 400);
      const row = { id: "c" + String(++db.seq).padStart(14, "0"), ...body };
      db.counters.push(row);
      return { ...row };
    }
    const row = db.counters.find((item) => item.id === decodeURIComponent(base.split("/").pop()));
    for (const [key, value] of Object.entries(JSON.parse(init.body))) row.sent += key.endsWith("+") ? value : -value;
    return { ...row };
  }
  const biz = /^\\/api\\/collections\\/businesses\\/records\\/([^/]+)$/.exec(base);
  if (biz) {
    if (method === "PATCH") { Object.assign((db.businesses[biz[1]] ??= {}), JSON.parse(init.body)); return {}; }
    return { ...(db.businesses[biz[1]] ?? {}) };
  }
  if (base === "/api/collections/business_members/records") {
    const filter = params.get("filter");
    const idFilter = /^id = "([^"]+)" && business = "([^"]+)"$/.exec(filter);
    const items = db.members.filter((row) => idFilter ? row.id === idFilter[1] && row.business === idFilter[2] : matches(row, filter.replace(' && role = "seller"', ' && role = "seller"')));
    return { items: items.map((row) => ({ ...row })) };
  }
  const member = /^\\/api\\/collections\\/business_members\\/records\\/([^/]+)$/.exec(base);
  if (member && method === "PATCH") { Object.assign(db.members.find((row) => row.id === member[1]), JSON.parse(init.body)); return {}; }
  throw new Error("unexpected pocketbase call " + method + " " + path);
}`;
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  if (specifier === "@/lib/server/pocketbase") return { url: ${JSON.stringify("data:text/javascript," + encodeURIComponent(stub))}, shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(new URL("../../", import.meta.url).href)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

const { reserveSend, getSendUsage, getSendLimitsOverview, writeSendLimits, peekSendCaps } = await import(new URL("./send-caps.ts", import.meta.url).href);
const db = globalThis.__capsDb;

const OWNER = "owner0000000001";
const BIZ = "biz000000000001";
const sellers = ["sellerA00000001", "sellerB00000001", "sellerC00000001"];
const NOW = new Date("2026-12-10T15:00:00Z"); // 12:00 en Buenos Aires
const TOMORROW = new Date("2026-12-11T15:00:00Z");
const NEXT_MONTH = new Date("2027-01-05T15:00:00Z");
const business = { userId: OWNER, businessId: BIZ, personal: false };
const own = (id) => ({ userId: id, businessId: undefined, personal: true });
const ctx = (channel, actorId, account = business) => ({ channel, account, actorId, ownerId: OWNER, businessId: BIZ });
const reset = () => { db.counters.length = 0; db.businesses = {}; db.members.length = 0; db.missingCounters = false; sellers.forEach((id, i) => db.members.push({ id: "mem" + String(i).padStart(12, "0"), business: BIZ, user: id, role: "seller", active: true })); };

// ---- "Enviado hoy" por número, sumando todos los vendedores (3 vendedores x 10 = 30) ----
reset();
for (const id of sellers) {
  const res = await reserveSend(ctx("whatsapp", id), 10, NOW);
  assert.equal(res.granted, 10, "sin topes nunca se rechaza");
  assert.equal(res.code, null);
}
let usage = await getSendUsage({ ownerId: OWNER, actorId: OWNER, businessId: BIZ }, NOW);
assert.equal(usage.whatsapp.business.today, 30, "el número del negocio muestra lo de todo el equipo");
assert.equal(usage.email.business.today, 0, "el correo cuenta aparte");
usage = await getSendUsage({ ownerId: OWNER, actorId: sellers[0], businessId: BIZ }, NOW);
assert.equal(usage.whatsapp.business.today, 30, "un vendedor ve el total del número, no solo lo suyo");
assert.deepEqual(usage.whatsapp.own, { today: 0 }, "su cuenta propia cuenta aparte");
assert.equal(usage.whatsapp.seller, null, "sin topes propios no hay medidor de tope");
const overview = await getSendLimitsOverview(BIZ, NOW);
assert.equal(overview.accounts.whatsapp.sentToday, 30);
assert.deepEqual(overview.sellers.map((s) => s.usage.whatsapp.today), [10, 10, 10], "el dato por vendedor queda disponible");
// Otro día: el contador de hoy vuelve a 0 (hora de Buenos Aires); el mes sigue sumando.
assert.equal((await getSendUsage({ ownerId: OWNER, actorId: OWNER, businessId: BIZ }, TOMORROW)).whatsapp.business.today, 0);
assert.deepEqual((await getSendLimitsOverview(BIZ, TOMORROW)).sellers.map((s) => s.usage.whatsapp.month), [10, 10, 10]);

// ---- Tope diario por número: se suma a todos los vendedores ----
reset();
db.businesses[BIZ] = { whatsapp_daily_cap: 25 };
assert.equal((await reserveSend(ctx("whatsapp", sellers[0]), 10, NOW)).granted, 10);
assert.equal((await reserveSend(ctx("whatsapp", sellers[1]), 10, NOW)).granted, 10);
const third = await reserveSend(ctx("whatsapp", sellers[2]), 10, NOW);
assert.equal(third.granted, 5, "el tercero solo entra hasta completar los 25 del número");
assert.equal(third.code, "send_cap_whatsapp_account_daily", "el error dice qué tope se alcanzó");
const fourth = await reserveSend(ctx("whatsapp", sellers[0]), 1, NOW);
assert.equal(fourth.granted, 0);
assert.equal(fourth.code, "send_cap_whatsapp_account_daily");
assert.equal((await getSendUsage({ ownerId: OWNER, actorId: OWNER, businessId: BIZ }, NOW)).whatsapp.business.cap, 25);
assert.equal((await reserveSend(ctx("whatsapp", sellers[0]), 1, TOMORROW)).granted, 1, "al día siguiente el tope diario se renueva");
// El dueño también cuenta en el número y tiene el mismo tope de cuenta (no tiene tope de vendedor).
reset();
db.businesses[BIZ] = { email_daily_cap: 0, gmail_daily_cap: 3 };
assert.equal((await reserveSend({ ...ctx("email", OWNER) }, 5, NOW)).granted, 3);
assert.equal((await reserveSend(ctx("email", OWNER), 1, NOW)).code, "send_cap_email_account_daily");
// El tope de Gmail no frena a WhatsApp.
assert.equal((await reserveSend(ctx("whatsapp", OWNER), 5, NOW)).granted, 5);

// ---- Topes por vendedor, diario y mensual, por canal ----
reset();
Object.assign(db.members[0], { gmail_daily_cap: 4, gmail_monthly_cap: 6 });
const a = sellers[0];
assert.equal((await reserveSend(ctx("email", a), 3, NOW)).granted, 3);
const dayCut = await reserveSend(ctx("email", a), 3, NOW);
assert.equal(dayCut.granted, 1, "queda 1 del tope diario de 4");
assert.equal(dayCut.code, "send_cap_email_seller_daily");
assert.equal((await reserveSend(ctx("email", a), 1, NOW)).code, "send_cap_email_seller_daily");
const monthCut = await reserveSend(ctx("email", a), 3, TOMORROW);
assert.equal(monthCut.granted, 2, "al día siguiente hay 4 diarios pero solo quedan 2 del mes (6 - 4)");
assert.equal(monthCut.code, "send_cap_email_seller_monthly");
assert.equal((await reserveSend(ctx("email", a), 1, TOMORROW)).code, "send_cap_email_seller_monthly");
assert.equal((await reserveSend(ctx("email", a), 4, NEXT_MONTH)).granted, 4, "el mes siguiente el tope mensual se renueva");
assert.equal((await reserveSend(ctx("whatsapp", a), 50, NOW)).granted, 50, "los topes de Gmail no limitan a WhatsApp");
assert.equal((await reserveSend(ctx("email", sellers[1]), 50, NOW)).granted, 50, "ni a otro vendedor sin topes");
// Los topes del vendedor valen con su cuenta propia y con la del negocio, y suman entre ellas.
reset();
Object.assign(db.members[0], { whatsapp_daily_cap: 5 });
assert.equal((await reserveSend(ctx("whatsapp", a, business), 3, NOW)).granted, 3);
const viaOwn = await reserveSend(ctx("whatsapp", a, own(a)), 4, NOW);
assert.equal(viaOwn.granted, 2, "3 con la del negocio + 2 con la propia = 5");
assert.equal(viaOwn.code, "send_cap_whatsapp_seller_daily");
// Su cuenta propia no cuenta en el número del negocio ni lo limita.
db.businesses[BIZ] = { whatsapp_daily_cap: 3 };
const ownUsage = await getSendUsage({ ownerId: OWNER, actorId: a, businessId: BIZ }, NOW);
assert.equal(ownUsage.whatsapp.business.today, 3);
assert.deepEqual(ownUsage.whatsapp.own, { today: 2 });
assert.deepEqual(ownUsage.whatsapp.seller, { today: 5, month: 5, dailyCap: 5, monthlyCap: 0 }, "el vendedor ve su uso contra su tope");
// Un admin (o el dueño) no tiene topes de vendedor aunque otro rol los tuviera.
db.members.push({ id: "memadmin0000001", business: BIZ, user: "admin0000000001", role: "admin", active: true, whatsapp_daily_cap: 1 });
assert.equal((await reserveSend({ ...ctx("whatsapp", "admin0000000001", own("admin0000000001")) }, 4, NOW)).granted, 4);

// ---- Reservas simultáneas: nunca se pasan del tope ----
reset();
db.businesses[BIZ] = { whatsapp_daily_cap: 5 };
const results = await Promise.all(Array.from({ length: 20 }, (_, i) => reserveSend(ctx("whatsapp", sellers[i % 3]), 1, NOW)));
const granted = results.reduce((sum, r) => sum + r.granted, 0);
assert.ok(granted >= 1 && granted <= 5, `concurrentes: ${granted} concedidos con tope 5`);
assert.equal(db.counters.reduce((sum, row) => sum + row.sent, 0), granted, "el contador queda igual a lo concedido (el exceso se devolvió)");
reset();
Object.assign(db.members[0], { gmail_daily_cap: 3 });
const mine = await Promise.all(Array.from({ length: 10 }, () => reserveSend(ctx("email", sellers[0]), 1, NOW)));
const mineGranted = mine.reduce((sum, r) => sum + r.granted, 0);
assert.ok(mineGranted >= 1 && mineGranted <= 3, "el tope de vendedor tampoco se pasa en paralelo");

// ---- settle devuelve lo que no salió ----
reset();
db.businesses[BIZ] = { whatsapp_daily_cap: 10 };
const batch = await reserveSend(ctx("whatsapp", sellers[0]), 10, NOW);
assert.equal((await reserveSend(ctx("whatsapp", sellers[1]), 1, NOW)).granted, 0, "lote completo reservado");
await batch.settle(4);
await batch.settle(0); // idempotente
assert.equal((await getSendUsage({ ownerId: OWNER, actorId: OWNER, businessId: BIZ }, NOW)).whatsapp.business.today, 4, "solo cuenta lo que salió");
assert.equal((await reserveSend(ctx("whatsapp", sellers[1]), 10, NOW)).granted, 6, "lo devuelto vuelve a quedar disponible");

// ---- peekSendCaps (validación al programar) ----
reset();
Object.assign(db.members[0], { whatsapp_daily_cap: 7, whatsapp_monthly_cap: 20 });
await reserveSend(ctx("whatsapp", sellers[0]), 2, NOW);
const peek = await peekSendCaps(ctx("whatsapp", sellers[0], own(sellers[0])), NOW);
assert.deepEqual(peek.caps, { accountDaily: 0, sellerDaily: 7, sellerMonthly: 20 });
assert.deepEqual(peek.usage, { accountToday: 0, sellerToday: 2, sellerMonth: 2 });

// ---- Migración sin aplicar: el envío sigue como antes ----
reset();
db.missingCounters = true;
const legacy = await reserveSend(ctx("whatsapp", sellers[0]), 3, NOW);
assert.equal(legacy.granted, 3);
await legacy.settle(0);
assert.equal((await getSendUsage({ ownerId: OWNER, actorId: OWNER, businessId: BIZ }, NOW)).whatsapp.business.today, 0);

// ---- Configuración del dueño: solo vendedores de este negocio ----
reset();
const memberId = db.members[1].id;
assert.deepEqual(await writeSendLimits(BIZ, { member: { id: memberId, caps: { gmail: { daily: 9, monthly: 90 }, whatsapp: { daily: 0 } } } }), { ok: true });
assert.deepEqual([db.members[1].gmail_daily_cap, db.members[1].gmail_monthly_cap, db.members[1].whatsapp_daily_cap], [9, 90, 0]);
assert.deepEqual(await writeSendLimits(BIZ, { member: { id: "nope00000000000", caps: { gmail: { daily: 1 } } } }), { ok: false, status: 404, code: "not_found" }, "una fila que no es de este negocio no se toca");
db.members.push({ id: "memadmin0000002", business: BIZ, user: "admin0000000002", role: "admin", active: true });
assert.deepEqual(await writeSendLimits(BIZ, { member: { id: "memadmin0000002", caps: { gmail: { daily: 1 } } } }), { ok: false, status: 403, code: "forbidden" }, "solo los vendedores tienen topes");
assert.deepEqual(await writeSendLimits(BIZ, { account: { gmail: 12, whatsapp: 0 } }), { ok: true });
assert.deepEqual(db.businesses[BIZ], { gmail_daily_cap: 12, whatsapp_daily_cap: 0 });

console.log("send-caps selfcheck ok");
