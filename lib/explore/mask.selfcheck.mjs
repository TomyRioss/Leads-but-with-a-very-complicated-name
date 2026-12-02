import assert from "node:assert/strict";
import { visitorMessage, maskEmail, maskLead, maskName, maskPhone, maskProposals, maskRun, maskText, maskUrl, restoreLeadText } from "./mask.ts";

// Nombre: se conserva la mitad inicial de los caracteres; el 50% final (redondeo hacia abajo, al menos 1) son asteriscos.
assert.equal(maskName("Café Armenia"), "Café A******");
assert.equal(maskName("Wodes | Agencia de Marketing"), "Wodes | Agenci**************");
assert.equal(maskName("Panadería La Estrella"), "Panadería L**********");
assert.equal(maskName("Y"), "*");
assert.equal(maskName("de"), "d*");
assert.equal(maskName(""), "");
assert.equal(maskName("   "), "   ");
assert.equal(maskName("寿司店"), "寿司*");
assert.equal(maskName("Café Sol"), "Café****"); // é descompuesto
for (const sample of ["Wodes | Agencia de Marketing", "Café Armenia", "Ñandú Müller 24h", "ab", "abc", "abcd", "abcde"]) {
  const out = maskName(sample);
  const chars = Array.from(sample.normalize("NFC"));
  const stars = Array.from(out).filter((char) => char === "*").length;
  assert.equal(Array.from(out).length, chars.length, `mismo largo: ${sample}`);
  assert.equal(stars, Math.max(Math.floor(chars.length / 2), 1), `50% final: ${sample}`);
  assert.ok(out.endsWith("*".repeat(stars)), `asteriscos al final: ${sample}`);
  assert.ok(sample.normalize("NFC").startsWith(out.slice(0, chars.length - stars)), `mitad inicial intacta: ${sample}`);
}

// Teléfono: separadores intactos y el 50% final de los dígitos en asteriscos.
assert.equal(maskPhone("5491155894900"), "5491155******");
assert.equal(maskPhone("5491144445578"), "5491144******");
assert.equal(maskPhone("+54 11 4444-5578"), "+54 11 44**-****");
assert.equal(maskPhone("+57 300 123 4567"), "+57 300 1** ****");
assert.equal(maskPhone("4444-5578"), "4444-****");
assert.equal(maskPhone("12345"), "123**");
assert.equal(maskPhone("7"), "*");
assert.equal(maskPhone(""), "");
assert.equal(maskPhone("sin teléfono"), "sin teléfono");
assert.ok(!/5894900|5578/.test(maskPhone("5491155894900") + maskPhone("+54 11 4444-5578")));

// Email: 50% final del texto en asteriscos.
assert.equal(maskEmail("contacto@nomada.com.ar"), "contacto@no***********");
assert.equal(maskEmail("contacto@gmail.com"), "contacto@*********");
assert.equal(maskEmail("ab@x.io"), "ab@x***");
assert.equal(maskEmail("no-es-email"), "no-es-*****");
assert.equal(maskEmail("a"), "*");
assert.equal(maskEmail(""), "");
assert.ok(!maskEmail("contacto@cafearmenia.com").includes("cafearmenia.com"));

// URL: solo host enmascarado, sin ruta ni query ni credenciales.
assert.equal(maskUrl("https://www.cafearmenia.com/menu?x=1#a"), "ca****.com");
assert.equal(maskUrl("cafearmenia.com.ar"), "ca****.com.ar");
assert.equal(maskUrl("http://user:pw@cafearmenia.com:8080/x"), "ca****.com");
assert.equal(maskUrl("cafearmenia.com:8080/x"), "ca****.com");
assert.equal(maskUrl("https://instagram.com/cafearmenia"), "in****.com");
assert.equal(maskUrl(""), "");
assert.equal(maskUrl("localhost"), "lo****");
assert.ok(!/armenia|menu|pw|user/i.test(maskUrl("http://user:pw@cafearmenia.com/menu")));

// maskText sobre dirección con números.
assert.equal(maskText("Av. San Martín 1234, Mendoza"), "A*. S** Ma**** 12**, Me****");

// Lead completo.
const lead = {
  id: "abc123", name: "Café Armenia", category: "Cafetería", description: "Café Armenia sirve desayunos. Escribinos a hola@cafearmenia.com o visitá www.cafearmenia.com, +54 11 4444-5578.",
  address: "Av. San Martín 1234, Mendoza", country_code: "AR", city: "Mendoza", district: "Centro", phone: "+54 11 4444-5578", whatsapp: "5491144445578",
  email: "hola@cafearmenia.com", website: "https://www.cafearmenia.com/", maps_url: "https://www.google.com/maps/place/Caf%C3%A9+Armenia", average_rating: "4.5", review_count: "1900",
};
const masked = maskLead(lead);
const dump = JSON.stringify(masked);
for (const secret of ["Café Armenia", "Armenia", "hola@cafearmenia.com", "cafearmenia", "4444-5578", "5491144445578", "San Martín", "google.com", "place/"]) assert.ok(!dump.includes(secret), `leaked: ${secret}`);
assert.equal(masked.name, "Café A******");
assert.equal(masked.phone, "+54 11 44**-****");
assert.equal(masked.whatsapp, "5491144******");
assert.equal(masked.email, "hola@cafea**********");
assert.equal(masked.maps_url, "");
assert.equal(masked.id, lead.id);
assert.equal(masked.category, "Cafetería");
assert.equal(masked.city, "Mendoza");
assert.equal(masked.review_count, "1900");
assert.equal(maskLead({ ...lead, description: undefined }).description, undefined);
assert.equal(maskLead({ ...lead, phone: "", whatsapp: "", email: "", website: "" }).email, "");

// Propuestas: destinatario, asunto y cuerpo.
const proposals = [
  { leadId: "abc123", channel: "whatsapp", to: "5491144445578", subject: "", body: "Hola, cómo están? Somos el equipo de Loruppa (https://loruppa.com). Vimos que Café Armenia atiende en Mendoza." },
  { leadId: "abc123", channel: "gmail", to: "hola@cafearmenia.com", subject: "Para CAFÉ ARMENIA", body: "Escribimos a hola@cafearmenia.com" },
];
const maskedProposals = maskProposals(proposals, [lead]);
const proposalDump = JSON.stringify(maskedProposals);
for (const secret of ["Café Armenia", "CAFÉ ARMENIA", "Armenia", "ARMENIA", "cafearmenia", "5491144445578", "hola@cafearmenia.com"]) assert.ok(!proposalDump.includes(secret), `proposal leaked: ${secret}`);
assert.ok(maskedProposals[0].body.includes("https://loruppa.com"), "el dominio del producto no se toca");
assert.ok(maskedProposals[0].body.includes("Café A******"));
assert.equal(maskedProposals[0].to, "5491144******");
assert.equal(maskedProposals[1].to, "hola@cafea**********");

// Ida y vuelta de ediciones: el texto editado sobre el enmascarado vuelve a los datos reales.
assert.equal(restoreLeadText("Hola Café A******, ¿cómo andan?", lead), "Hola Café Armenia, ¿cómo andan?");
assert.equal(restoreLeadText("texto sin datos", lead), "texto sin datos");
assert.equal(restoreLeadText("Café A******", undefined), "Café A******");

// Corrida completa: ningún dato real en el JSON.
const run = { token: "x", input: { mode: "text", description: "d" }, campaignId: "c", product: null, competitors: null, campaigns: null, leads: [lead], proposals };
const view = maskRun(run);
assert.equal(view.masked, true);
const runDump = JSON.stringify(view);
for (const secret of ["Café Armenia", "Armenia", "cafearmenia", "4444-5578", "5491144445578", "Martín", "google.com", "hola@cafearmenia.com"]) assert.ok(!runDump.includes(secret), `run leaked: ${secret}`);
assert.equal(maskRun({ ...run, leads: null, proposals: null }).leads, null);
assert.equal(maskRun({ ...run, leads: null, proposals: null }).proposals, null);
// El original no se modifica.
assert.equal(run.leads[0].name, "Café Armenia");

// Stream de un paso para el visitante: nunca sale texto crudo del modelo; item y data salen enmascarados.
const raw1 = JSON.stringify({ subject: "Para Café Armenia", body: "Hola Café Armenia" });
assert.equal(visitorMessage("proposals", { t: raw1 }, [lead]), null);
assert.equal(visitorMessage("proposals", { reset: true }, [lead]), null);
assert.equal(visitorMessage("proposals", { foo: "Café Armenia" }, [lead]), null);
assert.deepEqual(visitorMessage("proposals", { error: "step_failed" }, [lead]), { error: "step_failed" });
const item = visitorMessage("proposals", { item: proposals[1], t: raw1 }, [lead]);
assert.ok(!JSON.stringify(item).match(/Café Armenia|CAFÉ ARMENIA|cafearmenia/i));
assert.deepEqual(Object.keys(item), ["item"]);
const done = visitorMessage("proposals", { data: proposals }, [lead]);
assert.equal(done.masked, true);
assert.ok(!JSON.stringify(done).match(/Café Armenia|Armenia|cafearmenia|5491144445578/));
const leadsDone = visitorMessage("leads", { data: [lead] }, []);
assert.ok(!JSON.stringify(leadsDone).match(/Café Armenia|Armenia|cafearmenia|4444-5578|5491144445578|google/));
assert.deepEqual(visitorMessage("leads", { data: { raw: "Café Armenia" } }, []), { data: null, masked: true });

// Caso reportado: negocio de agencia con email y WhatsApp.
const wodes = maskLead({ ...lead, name: "Wodes | Agencia de Marketing", whatsapp: "5491155894900", email: "contacto@nomada.com.ar", phone: "" });
assert.equal(wodes.name, "Wodes | Agenci**************");
assert.equal(wodes.whatsapp, "5491155******");
assert.equal(wodes.email, "contacto@no***********");
assert.equal(wodes.phone, "");
assert.ok(!JSON.stringify(wodes).match(/Marketing|5894900|nomada\.com/));

console.log("explore mask selfcheck ok");
