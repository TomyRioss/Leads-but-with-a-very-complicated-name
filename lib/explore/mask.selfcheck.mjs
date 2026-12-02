import assert from "node:assert/strict";
import { visitorMessage, maskEmail, maskLead, maskName, maskPhone, maskProposals, maskRun, maskText, maskUrl, restoreLeadText } from "./mask.ts";

// Nombre: primeras letras de cada palabra, el resto oculto.
assert.equal(maskName("Café Armenia"), "Ca** Ar****");
assert.equal(maskName("Panadería La Estrella"), "Pa**** L* Es****");
assert.equal(maskName("Y"), "*");
assert.equal(maskName("de"), "d*");
assert.equal(maskName("Bar & Grill"), "B** & Gr***");
assert.equal(maskName("O'Brien's"), "*'Br***'*");
assert.equal(maskName(""), "");
assert.equal(maskName("   "), "   ");
assert.equal(maskName("Ñandú Müller 24h"), "Ña*** Mü**** 2**");
assert.equal(maskName("Zażółć gęślą"), "Za**** gę***");
assert.equal(maskName("寿司店"), "寿**");
assert.equal(maskName("Café Sol"), "Ca** S**"); // é descompuesto
assert.ok(!maskName("Café Armenia").includes("fé"));

// Teléfono: separadores, país/área y últimos 2 dígitos.
assert.equal(maskPhone("+54 11 4444-5578"), "+54 11 ****-**78");
assert.equal(maskPhone("5491144445578"), "5491*******78");
assert.equal(maskPhone("+57 300 123 4567"), "+57 30* *** **67");
assert.equal(maskPhone("4444-5578"), "****-**78");
assert.equal(maskPhone("12345"), "*****");
assert.equal(maskPhone(""), "");
assert.equal(maskPhone("sin teléfono"), "sin teléfono");
assert.ok(!/4444|5555/.test(maskPhone("+54 11 4444-5555")));

// Email.
assert.equal(maskEmail("contacto@gmail.com"), "co****@g****.com");
assert.equal(maskEmail("ab@x.io"), "a*@*.io");
assert.equal(maskEmail("a@cafearmenia.com.ar"), "*@c****.com.ar");
assert.equal(maskEmail("ventas@mail.cafearmenia.com"), "ve****@m***.c****.com");
assert.equal(maskEmail("jürgen.müller@ünï.de"), "jü****@ü**.de");
assert.equal(maskEmail("no-es-email"), "n*-e*-em***");
assert.equal(maskEmail(""), "");
assert.ok(!maskEmail("contacto@cafearmenia.com").includes("cafearmenia"));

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
for (const secret of ["Café", "Armenia", "armenia", "4444", "hola@", "cafearmenia", "San Martín", "google.com", "place/"]) assert.ok(!dump.includes(secret), `leaked: ${secret}`);
assert.equal(masked.name, "Ca** Ar****");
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
for (const secret of ["Café", "CAFÉ", "Armenia", "ARMENIA", "cafearmenia", "5491144445578", "hola@"]) assert.ok(!proposalDump.includes(secret), `proposal leaked: ${secret}`);
assert.ok(maskedProposals[0].body.includes("https://loruppa.com"), "el dominio del producto no se toca");
assert.ok(maskedProposals[0].body.includes("Ca** Ar****"));
assert.equal(maskedProposals[1].to, "h***@c****.com");

// Ida y vuelta de ediciones: el texto editado sobre el enmascarado vuelve a los datos reales.
assert.equal(restoreLeadText("Hola Ca** Ar****, ¿cómo andan?", lead), "Hola Café Armenia, ¿cómo andan?");
assert.equal(restoreLeadText("texto sin datos", lead), "texto sin datos");
assert.equal(restoreLeadText("Ca** Ar****", undefined), "Ca** Ar****");

// Corrida completa: ningún dato real en el JSON.
const run = { token: "x", input: { mode: "text", description: "d" }, campaignId: "c", product: null, competitors: null, campaigns: null, leads: [lead], proposals };
const view = maskRun(run);
assert.equal(view.masked, true);
const runDump = JSON.stringify(view);
for (const secret of ["Café", "Armenia", "cafearmenia", "4444", "5491144445578", "Martín", "google.com"]) assert.ok(!runDump.includes(secret), `run leaked: ${secret}`);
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
assert.ok(!JSON.stringify(item).match(/Café|CAFÉ|cafearmenia/i));
assert.deepEqual(Object.keys(item), ["item"]);
const done = visitorMessage("proposals", { data: proposals }, [lead]);
assert.equal(done.masked, true);
assert.ok(!JSON.stringify(done).match(/Café|Armenia|cafearmenia|5491144445578/));
const leadsDone = visitorMessage("leads", { data: [lead] }, []);
assert.ok(!JSON.stringify(leadsDone).match(/Café|Armenia|cafearmenia|4444|google/));
assert.deepEqual(visitorMessage("leads", { data: { raw: "Café Armenia" } }, []), { data: null, masked: true });

console.log("explore mask selfcheck ok");
