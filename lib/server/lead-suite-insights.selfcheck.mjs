// Self-check de los cálculos de Lead Suite insights: node --experimental-strip-types lib/server/lead-suite-insights.selfcheck.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

// Resuelve el alias "@/...", los imports relativos sin extensión y stubea ai-usage (solo para este script).
const root = fileURLToPath(new URL("../../", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/server/ai-usage") return { url: "data:text/javascript,export const recordAiUsage = () => {};", shortCircuit: true }; // evita cargar pocketbase.ts (parameter properties)
    const base = specifier.startsWith("@/") ? pathToFileURL(root + specifier.slice(2)).href
      : specifier.startsWith(".") && context.parentURL ? new URL(specifier, context.parentURL).href : null;
    if (base && !/\.[cm]?[jt]s$/.test(base) && existsSync(fileURLToPath(base + ".ts"))) return next(base + ".ts", context);
    return next(specifier, context);
  },
});

const { computeInsightMetrics, fallbackAnalysis, localParts, parseObservations } = await import("./lead-suite-insights.ts");

const TZ = "America/Argentina/Buenos_Aires"; // UTC-3, sin horario de verano
const lead = (id, contactStatus, extra = {}) => ({ id, name: `Lead ${id}`, category: "Inmobiliaria", city: "CABA", phone: "", website: "", batchId: "b", contactStatus, lastContactedAt: null, ...extra });
let n = 0;
const contact = (leadId, channel, status, contactedAt) => ({ id: `c${++n}`, leadId, leadName: `Lead ${leadId}`, channel, message: "", status, notes: "", contactedAt, created: contactedAt });

// Hora local: 18:30Z = 15:30 en Buenos Aires; 2026-11-09 es lunes.
assert.deepEqual(localParts("2026-11-09T18:30:00.000Z", TZ), { date: "2026-11-09", weekday: 0, hour: 15 });
assert.deepEqual(localParts("2026-11-10T02:00:00.000Z", TZ), { date: "2026-11-09", weekday: 0, hour: 23 });

const now = new Date("2026-11-13T12:00:00.000Z");
const leads = [
  lead("a", "replied", { lastContactedAt: "2026-11-10T13:00:00.000Z", category: "Inmobiliaria", city: "CABA" }),
  lead("b", "contacted", { lastContactedAt: "2026-11-05T13:00:00.000Z", category: "Inmobiliaria", city: "CABA" }),
  lead("c", "won", { lastContactedAt: "2026-11-12T13:00:00.000Z", category: "Veterinaria", city: "Rosario" }),
  lead("d", "contacted", { lastContactedAt: "2026-11-12T20:00:00.000Z", category: "Veterinaria", city: "Rosario" }),
  lead("p", "contacted", { lastContactedAt: "2026-10-20T13:00:00.000Z" }),
];
const contacts = [
  // período actual: 2026-11-07 .. 2026-11-13
  contact("a", "whatsapp", "contacted", "2026-11-09T13:00:00.000Z"),
  contact("a", "whatsapp", "replied", "2026-11-10T13:00:00.000Z"), // respondió 24 h después
  contact("b", "email", "contacted", "2026-11-09T13:00:00.000Z"),
  contact("c", "whatsapp", "contacted", "2026-11-11T13:00:00.000Z"),
  contact("c", "whatsapp", "won", "2026-11-12T01:00:00.000Z"), // 12 h después
  contact("d", "email", "contacted", "2026-11-12T20:00:00.000Z"),
  // período anterior: 2026-11-01 .. 2026-11-07
  contact("p", "phone", "contacted", "2026-11-02T13:00:00.000Z"),
];

const m = computeInsightMetrics(contacts, leads, { from: "2026-11-07T03:00:00.000Z", to: "2026-11-13T12:00:00.000Z", timeZone: TZ, now });

assert.equal(m.totalContacts, 6);
assert.deepEqual(m.kpis.contacts, { value: 6, previous: 1 });
assert.equal(m.kpis.replyRate.value, 0.5); // a y c de 4 leads
assert.equal(m.kpis.replyRate.previous, 0);
assert.equal(m.kpis.avgReplyHours.value, 18); // (24 + 12) / 2
assert.equal(m.kpis.avgReplyHours.previous, null);
assert.deepEqual(m.kpis.bestChannel, { channel: "whatsapp", replyRate: 1, leads: 2 });
assert.deepEqual(m.kpis.bestHour, { hour: 10, replyRate: 2 / 3, leads: 3 }); // a, b y c: primer contacto 13:00Z = 10 h local; respondieron a y c
assert.equal(m.kpis.overdue, 2); // b (8 días) y p (24 días); d tiene < 3 días
assert.deepEqual(m.overdue.map((item) => item.id), ["p", "b"]);

assert.deepEqual(m.funnel.map((stage) => [stage.stage, stage.count]), [["contacted", 4], ["replied", 2], ["meeting", 1], ["won", 1]]);
assert.equal(m.funnel[0].rateFromPrev, null);
assert.equal(m.funnel[1].rateFromPrev, 0.5);
assert.equal(m.funnel[3].rateFromPrev, 1);

assert.deepEqual(m.channels.map((c) => [c.channel, c.sent, c.leads, c.replied]), [["whatsapp", 4, 2, 2], ["email", 2, 2, 0]]);
assert.equal(m.trendUnit, "day");
assert.equal(m.trend.length, 7);
assert.equal(m.trend[0].date, "2026-11-07");
assert.deepEqual(m.trend.find((d) => d.date === "2026-11-09"), { date: "2026-11-09", sent: 2, replies: 0 });
assert.deepEqual(m.trend.find((d) => d.date === "2026-11-11"), { date: "2026-11-11", sent: 1, replies: 1 }); // 01:00Z del 12 = 22 h local del 11
assert.equal(m.heat.sent[0][10], 2); // lunes 10 h
assert.equal(m.heat.replies[1][10], 1); // martes 10 h
assert.equal(m.heat.sent.flat().reduce((a, b) => a + b, 0), 4);
assert.deepEqual(m.categories.map((g) => [g.name, g.leads, g.replied]), [["Inmobiliaria", 2, 1], ["Veterinaria", 2, 1]]);

// Comparación semanal: semana actual (7 días hasta `to`) vs anterior vs promedio de las 4 previas.
assert.equal(m.weekly, null); // sin `weekly: true` no se calcula (p. ej. el servidor MCP)
const week = { from: "2026-11-07T03:00:00.000Z", to: "2026-11-13T12:00:00.000Z", timeZone: TZ, now, weekly: true };
const history = [
  // semana 2 (23-30 oct)
  contact("q", "whatsapp", "contacted", "2026-10-25T13:00:00.000Z"),
  contact("q", "whatsapp", "replied", "2026-10-26T13:00:00.000Z"), // 24 h
  contact("r", "email", "contacted", "2026-10-26T13:00:00.000Z"),
  // semana 3 (16-23 oct)
  contact("s", "phone", "contacted", "2026-10-18T13:00:00.000Z"),
  contact("s", "phone", "replied", "2026-10-18T14:00:00.000Z"), // 1 h
  contact("t", "email", "contacted", "2026-10-19T13:00:00.000Z"),
  // semana 4 (9-16 oct)
  contact("u", "whatsapp", "contacted", "2026-10-10T13:00:00.000Z"),
  // fuera de las 5 semanas: no entra
  contact("u", "whatsapp", "contacted", "2026-10-01T13:00:00.000Z"),
];
const leads2 = [
  ...leads,
  lead("q", "replied", { lastContactedAt: "2026-10-26T13:00:00.000Z" }),
  lead("r", "contacted", { lastContactedAt: "2026-10-26T13:00:00.000Z" }),
  lead("s", "replied", { lastContactedAt: "2026-10-18T14:00:00.000Z" }),
  lead("t", "contacted", { lastContactedAt: "2026-10-19T13:00:00.000Z" }),
  lead("u", "contacted", { lastContactedAt: "2026-10-10T13:00:00.000Z" }),
];
const w = computeInsightMetrics([...contacts, ...history], leads2, week).weekly;
assert.deepEqual(w.current, { contacts: 6, replyRate: 0.5, avgReplyHours: 18, overdue: 5, bestChannel: "whatsapp", bestHour: 10 }); // overdue = KPI (b, p, r, t, u)
assert.deepEqual(w.previous, { contacts: 1, replyRate: 0, avgReplyHours: null, overdue: 4, bestChannel: null, bestHour: null }); // p, r, t, u al 6 nov
assert.equal(w.previousWeeksWithData, 4);
assert.deepEqual(w.average, { contacts: 2, replyRate: 0.25, avgReplyHours: 12.5, overdue: 2.75 }); // (1+3+3+1)/4, (0+.5+.5+0)/4, (24+1)/2, (4+4+2+1)/4
// Los KPIs por rango no cambian al pedir la comparación semanal.
assert.deepEqual(computeInsightMetrics([...contacts, ...history], leads2, week).kpis.contacts, computeInsightMetrics([...contacts, ...history], leads2, { ...week, weekly: false }).kpis.contacts);

// Sin semanas previas con datos: estado vacío (promedio null, ninguna semana con datos).
const fresh = computeInsightMetrics(contacts.slice(0, 6), leads, week).weekly;
assert.equal(fresh.current.contacts, 6);
assert.equal(fresh.previous.contacts, 0);
assert.equal(fresh.previous.replyRate, null);
assert.equal(fresh.previousWeeksWithData, 0);
assert.deepEqual(fresh.average, { contacts: null, replyRate: null, avgReplyHours: null, overdue: null });
// Sin ningún contacto: todo vacío, sin errores.
const none = computeInsightMetrics([], [], week).weekly;
assert.deepEqual(none.current, { contacts: 0, replyRate: null, avgReplyHours: null, overdue: 0, bestChannel: null, bestHour: null });
assert.equal(none.previous.overdue, null);

// Rango largo → semanal, con lunes locales.
const weekly = computeInsightMetrics(contacts, leads, { from: "2026-08-15T03:00:00.000Z", to: "2026-11-13T12:00:00.000Z", timeZone: TZ, now });
assert.equal(weekly.trendUnit, "week");
assert.ok(weekly.trend.every((w) => new Date(`${w.date}T00:00:00Z`).getUTCDay() === 1));
assert.equal(weekly.trend.reduce((s, w) => s + w.sent + w.replies, 0), 7);

// Fallback honesto con pocos datos; con datos, nombra canal y vencidos.
const sparse = computeInsightMetrics(contacts.slice(0, 2), leads, { from: "2026-11-07T03:00:00.000Z", to: "2026-11-13T12:00:00.000Z", timeZone: TZ, now });
const few = fallbackAnalysis(sparse, "es", now);
assert.equal(few.insufficient, true);
assert.match(few.observations[0], /2 contactos/);
assert.ok(few.observations.length >= 3 && few.observations.length <= 5);
const full = fallbackAnalysis(m, "en", now);
assert.equal(full.insufficient, false);
assert.ok(full.observations.some((o) => o.includes("WhatsApp")));
assert.ok(full.observations.some((o) => o.includes("2 overdue")));
assert.ok(full.observations.length >= 3 && full.observations.length <= 5);

// Validación de la respuesta del modelo.
assert.deepEqual(parseObservations('{"observations":["a","b","c"]}'), ["a", "b", "c"]);
assert.equal(parseObservations('{"observations":["a","b"]}'), null);
assert.equal(parseObservations("no json"), null);
assert.deepEqual(parseObservations('{"observations":["a",1,"b",""," c "]}'), ["a", "b", "c"]); // descarta no-strings y vacíos, recorta
assert.equal(parseObservations('{"observations":["a","b","c","d","e","f"]}').length, 5);

console.log("lead-suite-insights selfcheck OK");
