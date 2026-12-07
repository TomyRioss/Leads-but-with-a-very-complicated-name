// Run: node lib/followups.selfcheck.mjs
// Seguimiento automático: fechas de los pasos dentro de 7 días del primer contacto, límites por plan y cancelación si respondió.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../", import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, next) { if (s.startsWith("@/")) return next(${JSON.stringify(root)} + s.slice(2) + ".ts", c); return next(s, c); }`)}`);
const f = await import("./followups.ts");
const plans = await import("./plans.ts");

const DAY = 86_400_000;
const BA = "America/Argentina/Buenos_Aires"; // UTC-3 sin horario de verano
const first = "2026-12-01T15:30:00.000Z"; // 12:30 en Buenos Aires

// 1. Pasos: día d a la hora local pedida (10:00 BA = 13:00Z), todos dentro de los 7 días del primer contacto.
const slots = f.followupSlots(first, [1, 3, 7], 10, BA);
assert.deepEqual(slots.map((s) => new Date(s.at).toISOString()), ["2026-12-02T13:00:00.000Z", "2026-12-04T13:00:00.000Z", "2026-12-08T13:00:00.000Z"]);
assert.deepEqual(slots.map((s) => s.step), [1, 2, 3]);
for (const s of slots) assert.ok(s.at > Date.parse(first) && s.at <= Date.parse(first) + 7 * DAY);

// 2. Día 7 con una hora posterior a la del primer contacto se pasaría de 7 días: va a la hora del día anterior (nunca más de 7 días).
const late = f.followupSlots(first, [7], 20, BA); // 20:00 BA del día 7 = 8/12 23:00Z > primer contacto + 7d (8/12 15:30Z)
assert.equal(late.length, 1);
assert.equal(new Date(late[0].at).toISOString(), "2026-12-07T23:00:00.000Z");
assert.ok(late[0].at <= Date.parse(first) + 7 * DAY);

// 3. Pasos que colisionan tras el ajuste se omiten (estrictamente crecientes).
const crowded = f.followupSlots(first, [6, 7], 20, BA);
assert.deepEqual(crowded.map((s) => s.step), [1]);
for (let i = 1; i < crowded.length; i++) assert.ok(crowded[i].at > crowded[i - 1].at);

// 4. Fecha inválida, sin pasos: nada. Otra zona horaria: otra hora UTC.
assert.deepEqual(f.followupSlots("no", [1], 10, BA), []);
assert.deepEqual(f.followupSlots(first, [], 10, BA), []);
assert.equal(new Date(f.followupSlots(first, [1], 10, "UTC")[0].at).toISOString(), "2026-12-02T10:00:00.000Z");

// 5. Primer contacto cerca de medianoche local: el día local, no el UTC.
const night = f.followupSlots("2026-12-02T01:00:00.000Z", [1], 9, BA); // 22:00 del 1/12 en BA -> día 1 = 2/12 09:00 BA = 12:00Z
assert.equal(new Date(night[0].at).toISOString(), "2026-12-02T12:00:00.000Z");

// 6. dueSlots: dentro del horizonte (30 min) y sin pasarse de la tolerancia (12 h).
const at = slots[0].at;
assert.equal(f.dueSlots(slots, at - 31 * 60_000).length, 0);
assert.equal(f.dueSlots(slots, at - 29 * 60_000).length, 1);
assert.equal(f.dueSlots(slots, at + 11 * 3_600_000).length, 1);
assert.equal(f.dueSlots(slots, at + 13 * 3_600_000).length, 0);

// 7. Límites por plan: sin plan 1 paso al día siguiente; con plan hasta 5 dentro de 1..7.
assert.equal(plans.followupMaxSteps(false), 1);
assert.equal(plans.followupMaxSteps(true), 5);
assert.deepEqual(f.normalizeSteps([2, 5], false), [1]);
assert.deepEqual(f.normalizeSteps([7, 1, 3], true), [1, 3, 7]);
assert.equal(f.normalizeSteps([1, 2, 3, 4, 5, 6], true), null); // más de 5
assert.equal(f.normalizeSteps([0, 3], true), null);
assert.equal(f.normalizeSteps([8], true), null);
assert.equal(f.normalizeSteps([1, 1], true), null);
assert.equal(f.normalizeSteps([1.5], true), null);
assert.equal(f.normalizeSteps([], true), null);
assert.deepEqual(f.parseFollowupInput({ enabled: true, steps: [1, 4], sendHour: 9 }, true), { enabled: true, steps: [1, 4], sendHour: 9 });
assert.deepEqual(f.parseFollowupInput({ steps: [1, 4] }, false), { steps: [1] });
assert.equal(f.parseFollowupInput({ sendHour: 24 }, true), null);
assert.equal(f.parseFollowupInput({ timezone: "Marte/Olimpo" }, true), null);
assert.equal(f.parseFollowupInput({ templateGmail: "x" }, true), null);
assert.equal(f.parseFollowupInput({}, true), null);
assert.equal(f.parseFollowupInput([], true), null);
// Al bajar de plan los pasos sobrantes dejan de regir.
const paid = { ...f.defaultFollowupRule(true), steps: [1, 2, 3, 4, 5] };
assert.deepEqual(f.effectiveRule(paid, false).steps, [1]);
assert.deepEqual(f.effectiveRule(paid, true).steps, [1, 2, 3, 4, 5]);

// 8. Primer contacto: solo "contacted", el más antiguo, y solo si es posterior a la activación de la regla.
const events = [
  { leadId: "a", contactedAt: "2026-12-03T10:00:00Z", status: "contacted" },
  { leadId: "a", contactedAt: "2026-12-05T10:00:00Z", status: "contacted" },
  { leadId: "b", contactedAt: "2026-11-30T10:00:00Z", status: "contacted" }, // antes de activar
  { leadId: "b", contactedAt: "2026-12-04T10:00:00Z", status: "contacted" }, // el primero sigue siendo el anterior
  { leadId: "c", contactedAt: "2026-12-04T10:00:00Z", status: "replied" },
];
const firsts = f.firstContacts(events, "2026-12-01T00:00:00Z");
assert.deepEqual([...firsts.entries()], [["a", "2026-12-03T10:00:00.000Z"]]);
assert.equal(f.firstContacts(events, "").size, 0);

// 9. Cancelación: respondió, cerrado, archivado, regla apagada, paso sobre el tope o fuera de los 7 días.
const ok = { ruleEnabled: true, step: 1, maxSteps: 5, contactStatus: "contacted", archived: false, hasReply: false, firstContactAt: first, sendAt: slots[0].at };
assert.equal(f.followupBlockReason(ok), null);
assert.equal(f.followupBlockReason({ ...ok, contactStatus: "replied" }), "replied");
assert.equal(f.followupBlockReason({ ...ok, hasReply: true }), "replied");
for (const status of ["meeting", "won", "lost"]) assert.equal(f.followupBlockReason({ ...ok, contactStatus: status }), "closed");
assert.equal(f.followupBlockReason({ ...ok, archived: true }), "archived");
assert.equal(f.followupBlockReason({ ...ok, ruleEnabled: false }), "disabled");
assert.equal(f.followupBlockReason({ ...ok, step: 2, maxSteps: 1 }), "over_limit"); // bajó de plan
assert.equal(f.followupBlockReason({ ...ok, sendAt: Date.parse(first) + 7 * DAY + 1 }), "too_late");
assert.equal(f.followupBlockReason({ ...ok, sendAt: Date.parse(first) + 7 * DAY }), null);

// 10. Idempotencia y canal: una clave por lead, canal y paso; WhatsApp primero, correo de respaldo, nunca ambos.
assert.equal(f.followupCardRef("abc", "whatsapp", 2), "fu:abc:whatsapp:2");
assert.ok(f.followupCardRef("a".repeat(15), "whatsapp", 5).length <= 64);
assert.equal(f.pickFollowupChannel({ whatsapp: true, email: true }), "whatsapp");
assert.equal(f.pickFollowupChannel({ whatsapp: false, email: true }), "email");
assert.equal(f.pickFollowupChannel({ whatsapp: false, email: false }), null);

console.log("followups selfcheck ok");
