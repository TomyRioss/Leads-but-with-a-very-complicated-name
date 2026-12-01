// Run: node --experimental-strip-types lib/lead-suite-report-plan.selfcheck.mjs
import assert from "node:assert/strict";
import { accountOutcome, alreadySent, hasWeeklyActivity, pendingSections, reportTargets } from "./lead-suite-report-plan.ts";

// Destinos: uno por negocio activo; sin negocios, un único destino sin negocio.
assert.deepEqual(reportTargets([{ id: "a", name: "A" }, { id: "b", name: "B" }]), [{ businessId: "a", businessName: "A" }, { businessId: "b", businessName: "B" }]);
assert.deepEqual(reportTargets([]), [{ businessId: "", businessName: "" }]);
assert.deepEqual(reportTargets([{ id: "a", name: "A" }, { id: "a", name: "A2" }, { id: "", name: "x" }]), [{ businessId: "a", businessName: "A" }], "dedupe y sin ids vacios");

// Idempotencia: solo se omite si ESE negocio ya envio ESA semana.
assert.equal(alreadySent({ weekStart: "2026-11-23", sentAt: "2026-11-30T12:00:00Z" }, "2026-11-23T00:00:00.000Z"), true);
assert.equal(alreadySent({ weekStart: "2026-11-16", sentAt: "2026-11-23T12:00:00Z" }, "2026-11-23T00:00:00.000Z"), false, "semana distinta");
assert.equal(alreadySent({ weekStart: "2026-11-23", sentAt: null }, "2026-11-23"), false, "guardado sin enviar");
assert.equal(alreadySent(null, "2026-11-23"), false);

// Actividad: basta con una de las dos semanas.
assert.equal(hasWeeklyActivity({ contactsInRange: 0 }, { contactsInRange: 0 }), false);
assert.equal(hasWeeklyActivity({ contactsInRange: 0 }, { contactsInRange: 2 }), true);
assert.equal(hasWeeklyActivity({ contactsInRange: 1 }, { contactsInRange: 0 }), true);

// Email: solo las secciones pendientes; nada pendiente = skipped.
const sections = [{ id: "a", sent: true }, { id: "b", sent: false }, { id: "c", sent: false }];
assert.deepEqual(pendingSections(sections).map((s) => s.id), ["b", "c"]);
assert.equal(pendingSections([{ sent: true }]).length, 0);
assert.equal(accountOutcome(0), "skipped");
assert.equal(accountOutcome(2), "sent");

console.log("lead-suite-report-plan selfcheck ok");
