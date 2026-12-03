// node lib/lead-thread.selfcheck.mjs
import assert from "node:assert/strict";
import { buildThread, canReplyVia, replyText, splitEmailLog, suggestedSubject } from "./lead-thread.ts";

const c = (id, status, contactedAt, extra = {}) => ({ id, leadId: "l1", leadName: "Lead", channel: "whatsapp", message: "", status, notes: "", contactedAt, created: contactedAt, ...extra });

assert.equal(replyText({ notes: "Respuesta: Sí, me interesa" }), "Sí, me interesa");
assert.equal(replyText({ notes: "Respuesta: Hola\n[Leadta WhatsApp sync]\nRubro: x" }), "Hola");
assert.deepEqual(splitEmailLog("Asunto\n\nCuerpo\n\nmás"), { subject: "Asunto", text: "Cuerpo\n\nmás" });
assert.deepEqual(splitEmailLog("solo texto"), { subject: "", text: "solo texto" });

const thread = buildThread([
  c("b", "replied", "2026-11-20T12:10:00.000Z", { notes: "Respuesta: Dale" }),
  c("a", "contacted", "2026-11-20T12:00:00.000Z", { message: "Hola" }),
  c("m", "meeting", "2026-11-21T12:00:00.000Z", { message: "Reunión con Lead", channel: "other" }),
  c("e", "contacted", "2026-11-19T12:00:00.000Z", { channel: "email", message: "Propuesta\n\nTe cuento" }),
]);
assert.deepEqual(thread.map((entry) => `${entry.kind}:${entry.id}`), ["out:e", "out:a", "in:b", "event:m"]);
assert.equal(thread[0].subject, "Propuesta");
assert.equal(suggestedSubject(thread), "Re: Propuesta");
assert.equal(suggestedSubject([{ kind: "out", id: "x", channel: "email", at: "", subject: "Re: Hola", text: "" }]), "Re: Hola");
assert.equal(suggestedSubject([]), "");
assert.equal(canReplyVia("whatsapp") && canReplyVia("email"), true);
assert.equal(canReplyVia("phone") || canReplyVia("instagram") || canReplyVia("other"), false);
console.log("lead-thread selfcheck ok");
