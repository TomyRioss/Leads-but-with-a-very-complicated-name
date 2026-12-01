// Run: node --experimental-strip-types lib/contacts-auto-update.selfcheck.mjs
// buildAutoUpdateItems: qué contactos de WhatsApp revisa el cron de "Actualización Automática".
import assert from "node:assert/strict";
import { AUTO_UPDATE_MAX_ITEMS, buildAutoUpdateItems } from "./contacts-auto-update.ts";

const lead = (n) => `lead${String(n).padStart(11, "0")}`;
const ref = (n) => n.toString(16).padStart(40, "0");

// Uno por lead (el primero = más reciente) y refs sin repetir.
assert.deepEqual(buildAutoUpdateItems([
  { lead: lead(1), message: " hola ", whatsapp_ref: ref(1) },
  { lead: lead(1), message: "viejo", whatsapp_ref: ref(2) },
  { lead: lead(2), message: "otro", whatsapp_ref: ref(1) },
  { lead: lead(3), message: "ok", whatsapp_ref: ref(3) },
]), [{ leadId: lead(1), ref: ref(1), message: "hola" }, { leadId: lead(3), ref: ref(3), message: "ok" }]);

// Sin ref (contactos previos a la migración), ref inválido, mensaje vacío o largo: se saltean sin error.
assert.deepEqual(buildAutoUpdateItems([
  { lead: lead(1), message: "a" },
  { lead: lead(2), message: "a", whatsapp_ref: "" },
  { lead: lead(3), message: "a", whatsapp_ref: "XYZ" },
  { lead: lead(4), message: "  ", whatsapp_ref: ref(4) },
  { lead: lead(5), message: "x".repeat(1501), whatsapp_ref: ref(5) },
  { lead: "bad", message: "a", whatsapp_ref: ref(6) },
]), []);

// Tope de syncWhatsAppContacts.
const many = Array.from({ length: 40 }, (_, i) => ({ lead: lead(i + 1), message: "m", whatsapp_ref: ref(i + 1) }));
assert.equal(buildAutoUpdateItems(many).length, AUTO_UPDATE_MAX_ITEMS);

console.log("contacts-auto-update selfcheck ok");
