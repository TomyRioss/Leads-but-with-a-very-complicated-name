import assert from "node:assert/strict";
import { weekStartIso, normalizeChannel, normalizeLeadStatus, toPbDate, fromPbDate, computeLeadSuiteMetrics, summarizeReplies, isCountedReply, effectiveLeadStatus, selectRecentReplies, selectContactedInRange, MIN_HUMAN_REPLY_DELAY_MS } from "./lead-suite.ts";

assert.equal(weekStartIso("2026-11-13T10:00:00Z"), "2026-11-09"); // Friday → Monday
assert.equal(weekStartIso("2026-11-09T00:00:00Z"), "2026-11-09");
assert.equal(weekStartIso("2026-11-15T23:59:00Z"), "2026-11-09"); // Sunday
assert.equal(normalizeChannel(" WhatsApp "), "whatsapp");
assert.equal(normalizeChannel("correo"), "email");
assert.equal(normalizeChannel("fax"), "other");
assert.equal(normalizeLeadStatus(""), "not_contacted");
assert.equal(normalizeLeadStatus("won"), "won");
assert.equal(toPbDate("2026-11-13T10:00:00Z"), "2026-11-13 10:00:00.000Z");
assert.equal(fromPbDate("2026-11-13 10:00:00.000Z"), "2026-11-13T10:00:00.000Z");
// Filter dates must use PocketBase's "YYYY-MM-DD HH:mm:ss.sssZ" (space, no "T"), from any input form.
for (const input of ["2026-11-13T10:00:00Z", "2026-11-13T07:00:00-03:00", new Date(Date.UTC(2026, 10, 13, 10))]) {
  assert.match(toPbDate(input), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(toPbDate(input), "2026-11-13 10:00:00.000Z");
}
assert.equal(fromPbDate(""), null);

const lead = (id, status, last, category) => ({ id, name: id, category, city: "", phone: "", website: "", batchId: "b", contactStatus: status, lastContactedAt: last });
const leads = new Map([
  ["a", lead("a", "contacted", "2026-11-01T12:00:00.000Z", "Inmobiliaria")],
  ["b", lead("b", "replied", "2026-11-12T13:00:00.000Z", "Inmobiliaria")],
  ["c", lead("c", "won", "2026-11-12T18:00:00.000Z", "Restaurante")],
  ["d", lead("d", "contacted", "2026-11-12T18:00:00.000Z", "")],
]);
const contacts = [
  { leadId: "a", channel: "whatsapp", contactedAt: "2026-11-01T12:00:00.000Z" },
  { leadId: "b", channel: "email", contactedAt: "2026-11-10T13:00:00.000Z" }, // 10:00 Buenos Aires
  { leadId: "b", channel: "whatsapp", contactedAt: "2026-11-12T13:00:00.000Z" },
  { leadId: "c", channel: "phone", contactedAt: "2026-11-12T18:00:00.000Z" }, // 15:00 Buenos Aires
  { leadId: "d", channel: "whatsapp", contactedAt: "2026-11-12T18:00:00.000Z" },
];
const now = new Date("2026-11-13T12:00:00Z");
const m = computeLeadSuiteMetrics(contacts, leads, { from: "2026-11-09T00:00:00.000Z", to: "2026-11-15T23:59:59.999Z" }, now);
assert.equal(m.totalContactedLeads, 4);
assert.equal(m.contactsInRange, 4);
assert.equal(m.leadsContactedInRange, 3);
assert.equal(m.byChannel.whatsapp, 2);
assert.equal(m.byChannel.email, 1);
assert.equal(m.byChannel.phone, 1);
assert.deepEqual({ ...m.byStatus }, { not_contacted: 0, contacted: 2, replied: 1, meeting: 0, won: 1, lost: 0 });
assert.equal(m.byWeek.length, 8);
assert.deepEqual(m.byWeek.at(-1), { weekStart: "2026-11-09", count: 4 });
assert.deepEqual(m.byWeek.at(-2), { weekStart: "2026-11-02", count: 0 });
assert.deepEqual(m.byWeek.at(-3), { weekStart: "2026-10-26", count: 1 });
assert.deepEqual(m.byCategory, [{ category: "Inmobiliaria", count: 1 }, { category: "Restaurante", count: 1 }]);
assert.equal(m.byHour.length, 24);
assert.equal(m.byHour[10], 2);
assert.equal(m.byHour[15], 2);
assert.equal(m.replyRate, 0.5);
assert.deepEqual(m.pendingFollowUps.map((l) => l.id), ["a"]);

const empty = computeLeadSuiteMetrics([], new Map(), { from: "2026-11-09T00:00:00Z", to: "2026-11-15T00:00:00Z" }, now);
assert.equal(empty.replyRate, 0);
assert.equal(empty.pendingFollowUps.length, 0);
// Regla de 2 minutos: una respuesta a menos de MIN_HUMAN_REPLY_DELAY_MS del último envío es automática (bot) y no cuenta.
// Límite inclusivo: a 1:59 no cuenta, a 2:00 sí cuenta.
assert.equal(MIN_HUMAN_REPLY_DELAY_MS, 120_000);
const sentAt = "2026-11-09T12:00:00.000Z";
const at = (ms) => new Date(Date.parse(sentAt) + ms).toISOString();
const r = summarizeReplies([
  { id: "s1", leadId: "x", status: "contacted", contactedAt: sentAt },
  { id: "r1", leadId: "x", status: "replied", contactedAt: at(119_000) }, // 1:59 → automática
  { id: "s2", leadId: "y", status: "contacted", contactedAt: sentAt },
  { id: "r2", leadId: "y", status: "replied", contactedAt: at(120_000) }, // 2:00 → cuenta
  { id: "r3", leadId: "z", status: "replied", contactedAt: sentAt }, // sin envío previo → cuenta
  { id: "s4", leadId: "w", status: "contacted", contactedAt: sentAt },
  { id: "m4", leadId: "w", status: "meeting", contactedAt: at(30_000) }, // avance manual → cuenta
]);
assert.equal(isCountedReply({ id: "r1", status: "replied" }, r), false);
assert.equal(isCountedReply({ id: "r2", status: "replied" }, r), true);
assert.equal(isCountedReply({ id: "r3", status: "replied" }, r), true);
assert.equal(isCountedReply({ id: "m4", status: "meeting" }, r), true);
assert.equal(isCountedReply({ id: "s1", status: "contacted" }, r), false);
assert.deepEqual([...r.automaticOnlyLeads], ["x"]);
assert.equal(effectiveLeadStatus("x", "replied", r), "contacted");
assert.equal(effectiveLeadStatus("y", "replied", r), "replied");

// En las métricas: el lead con solo una respuesta automática no suma a la tasa y vuelve a seguimiento pendiente.
const botLeads = new Map([
  ["x", lead("x", "replied", at(119_000), "")],
  ["y", lead("y", "replied", at(120_000), "")],
]);
const bot = computeLeadSuiteMetrics([
  { id: "s1", leadId: "x", channel: "whatsapp", status: "contacted", contactedAt: sentAt },
  { id: "r1", leadId: "x", channel: "whatsapp", status: "replied", contactedAt: at(119_000) },
  { id: "s2", leadId: "y", channel: "whatsapp", status: "contacted", contactedAt: sentAt },
  { id: "r2", leadId: "y", channel: "whatsapp", status: "replied", contactedAt: at(120_000) },
], botLeads, { from: "2026-11-09T00:00:00Z", to: "2026-11-15T00:00:00Z" }, now);
assert.equal(bot.replyRate, 0.5);
assert.equal(bot.byStatus.replied, 1);
assert.deepEqual(bot.pendingFollowUps.map((l) => l.id), ["x"]);
// Semanales: la respuesta automática no cuenta; la humana sí. Sin reuniones ni ventas.
assert.equal(bot.repliesInRange, 1);
assert.equal(bot.meetingsInRange, 0);
// Respuestas y reuniones del rango: leads distintos (replied + meeting del mismo lead = 1 respuesta, 1 reunión); won fuera del rango no cuenta.
const wk = computeLeadSuiteMetrics([
  { id: "w0", leadId: "m", channel: "whatsapp", status: "contacted", contactedAt: "2026-11-10T10:00:00.000Z" },
  { id: "w1", leadId: "m", channel: "whatsapp", status: "replied", contactedAt: "2026-11-10T12:00:00.000Z" },
  { id: "w2", leadId: "m", channel: "whatsapp", status: "meeting", contactedAt: "2026-11-11T12:00:00.000Z" },
  { id: "w3", leadId: "o", channel: "email", status: "won", contactedAt: "2026-11-01T12:00:00.000Z" },
], new Map(), { from: "2026-11-09T00:00:00Z", to: "2026-11-15T00:00:00Z" }, now);
assert.equal(wk.repliesInRange, 1);
assert.equal(wk.meetingsInRange, 1);
// Tarjeta "Respuestas recientes": sin respuesta, respuesta a 1 min y a 10 min → solo la de 10 min.
const recent = selectRecentReplies([
  { id: "n0", leadId: "n", status: "contacted", contactedAt: sentAt },
  { id: "f0", leadId: "f", status: "contacted", contactedAt: sentAt },
  { id: "f1", leadId: "f", status: "replied", contactedAt: at(60_000) },
  { id: "h0", leadId: "h", status: "contacted", contactedAt: sentAt },
  { id: "h1", leadId: "h", status: "replied", contactedAt: at(600_000) },
], 10);
assert.deepEqual(recent.map((c) => c.id), ["h1"]);
// Empate exacto de contactedAt con la respuesta antes que el envío en la entrada: el envío va primero → 0 ms, no cuenta.
const tie = summarizeReplies([
  { id: "tr", leadId: "t", status: "replied", contactedAt: sentAt },
  { id: "ts", leadId: "t", status: "contacted", contactedAt: sentAt },
]);
assert.equal(isCountedReply({ id: "tr", status: "replied" }, tie), false);
assert.deepEqual(selectRecentReplies([
  { id: "tr", leadId: "t", status: "replied", contactedAt: sentAt },
  { id: "ts", leadId: "t", status: "contacted", contactedAt: sentAt },
], 10), []);
// Lista "Contactados": leads con contacto en el rango, último contacto primero; canal/fecha del más nuevo; fuera de rango o sin lead no entran.
const contactedLead = (id, name, contactStatus) => ({ id, name, category: "Pizzería", city: "", phone: "", website: "", batchId: "b", contactStatus, lastContactedAt: null });
const contactedRange = { from: "2026-11-09T00:00:00Z", to: "2026-11-15T00:00:00Z" };
const contactedList = selectContactedInRange([
  { id: "a0", leadId: "a", channel: "email", status: "contacted", contactedAt: "2026-11-10T10:00:00.000Z" },
  { id: "a1", leadId: "a", channel: "whatsapp", status: "contacted", contactedAt: "2026-11-12T10:00:00.000Z" },
  { id: "b0", leadId: "b", channel: "phone", status: "meeting", contactedAt: "2026-11-13T10:00:00.000Z" },
  { id: "c0", leadId: "c", channel: "email", status: "contacted", contactedAt: "2026-10-01T10:00:00.000Z" },
  { id: "d0", leadId: "d", channel: "email", status: "contacted", contactedAt: "2026-11-11T10:00:00.000Z" },
], new Map([["a", contactedLead("a", "Alfa", "contacted")], ["b", contactedLead("b", "Beta", "meeting")], ["c", contactedLead("c", "Gamma", "contacted")]]), contactedRange);
assert.deepEqual(contactedList.map((item) => item.leadId), ["b", "a"]);
assert.equal(contactedList[1].channel, "whatsapp");
assert.equal(contactedList[1].contactsInRange, 2);
assert.equal(contactedList[1].contactedAt, "2026-11-12T10:00:00.000Z");
assert.equal(contactedList[0].status, "meeting");
assert.equal(selectContactedInRange([{ id: "x", leadId: "a", channel: "email", status: "contacted", contactedAt: "2026-11-10T10:00:00.000Z" }], new Map([["a", contactedLead("a", "Alfa", "contacted")]]), contactedRange, 0).length, 0);
console.log("lead-suite selfcheck ok");
