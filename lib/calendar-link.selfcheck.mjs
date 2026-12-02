import assert from "node:assert/strict";
import { calendarUtcStamp, googleCalendarUrl } from "./calendar-link.ts";

// Fechas en UTC con el formato YYYYMMDDTHHMMSSZ.
assert.equal(calendarUtcStamp(new Date("2026-12-05T13:30:00.000Z")), "20261205T133000Z");

// Offset local → UTC (-03:00 pasa a +3 h); fin = inicio + duración.
const url = new URL(googleCalendarUrl({ title: "Reunión con Café Ñandú", start: "2026-12-05T10:30:00-03:00", durationMinutes: 45, details: "Leadta · Café & Co\nLínea 2", email: "ana+leads@cafe.com.ar" }));
assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
assert.equal(url.searchParams.get("action"), "TEMPLATE");
assert.equal(url.searchParams.get("text"), "Reunión con Café Ñandú");
assert.equal(url.searchParams.get("dates"), "20261205T133000Z/20261205T141500Z");
assert.equal(url.searchParams.get("details"), "Leadta · Café & Co\nLínea 2");
assert.equal(url.searchParams.get("add"), "ana+leads@cafe.com.ar");

// Codificación: sin espacios, "&" ni saltos de línea crudos; la barra de dates queda sin codificar; "+" del email codificado.
const raw = googleCalendarUrl({ title: "A & B = C", start: "2026-12-05T10:00:00Z", details: "x&y=z\nfin", email: "a+b@x.com" });
assert.ok(!/[\s]/.test(raw));
assert.ok(raw.includes("text=A%20%26%20B%20%3D%20C"));
assert.ok(raw.includes("dates=20261205T100000Z/20261205T103000Z"));
assert.ok(raw.includes("details=x%26y%3Dz%0Afin"));
assert.ok(raw.includes("add=a%2Bb%40x.com"));

// Paréntesis, comillas, asterisco y ! se codifican (no rompen un link markdown).
const md = googleCalendarUrl({ title: "Demo (Café) *x* l'a!", start: "2026-12-05T10:00:00Z" });
assert.ok(!/[()*'!]/.test(md));
assert.equal(new URL(md).searchParams.get("text"), "Demo (Café) *x* l'a!");

// Sin email (o inválido): no hay parámetro add. Sin detalles: tampoco details.
for (const email of [undefined, "", "no-es-email", "a@b", "a b@x.com", "a@x.com\r\nBcc: z@y.com"]) {
  const link = googleCalendarUrl({ title: "Reunión", start: "2026-12-05T10:00:00Z", email });
  assert.ok(!link.includes("add="), String(email));
  assert.ok(!link.includes("details="));
}

// Fin explícito gana sobre la duración; fin <= inicio, título vacío o fecha inválida → null.
assert.ok(googleCalendarUrl({ title: "x", start: "2026-12-05T10:00:00Z", end: "2026-12-05T12:00:00Z", durationMinutes: 15 }).includes("dates=20261205T100000Z/20261205T120000Z"));
assert.equal(googleCalendarUrl({ title: "x", start: "2026-12-05T10:00:00Z", end: "2026-12-05T10:00:00Z" }), null);
assert.equal(googleCalendarUrl({ title: "   ", start: "2026-12-05T10:00:00Z" }), null);
assert.equal(googleCalendarUrl({ title: "x", start: "no-fecha" }), null);

// Límites: título 300, detalles 1000.
const long = new URL(googleCalendarUrl({ title: "t".repeat(500), start: "2026-12-05T10:00:00Z", details: "d".repeat(5000) }));
assert.equal(long.searchParams.get("text").length, 300);
assert.equal(long.searchParams.get("details").length, 1000);

console.log("calendar-link selfcheck ok");
