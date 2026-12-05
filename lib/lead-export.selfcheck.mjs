// Self-check de las columnas y la serialización de exportación de leads. Run: node lib/lead-export.selfcheck.mjs
import assert from "node:assert/strict";
import { LEAD_EXPORT_COLUMN_KEYS, leadExportPainText, toCsv } from "./lead-export.ts";

assert.deepEqual([...LEAD_EXPORT_COLUMN_KEYS], ["name", "phone", "email", "review_count", "website", "category", "pain_points"]);

// Dolores: etiquetas con "; ", o el texto guardado con saltos de línea aplanados.
assert.equal(leadExportPainText({ pain_points: "x", pain_points_detail: { tags: ["Demora", " Precios claros ", ""] } }), "Demora; Precios claros");
assert.equal(leadExportPainText({ pain_points: "A\nB", pain_points_detail: null }), "A; B");
assert.equal(leadExportPainText({ pain_points: "", pain_points_detail: null }), "");

// CSV: BOM, CRLF, escapado de comillas/comas/saltos, y prevención de inyección.
const csv = toCsv({
  columns: [{ label: "Nombre del negocio" }, { label: "Teléfono" }, { label: "Dolores" }],
  rows: [['Pizza "Don, Ugo"', "+54 11 5555-1234", "a; b"], ["=HYPERLINK(1)", "-cmd", "linea1\nlinea2"], ["@x", "+abc", ""]],
});
const lines = csv.split("\r\n");
assert.equal(lines[0], "﻿Nombre del negocio,Teléfono,Dolores");
assert.equal(lines[1], '"Pizza ""Don, Ugo""",+54 11 5555-1234,a; b');
assert.equal(lines[2], "'=HYPERLINK(1),'-cmd,\"linea1\nlinea2\"");
assert.equal(lines[3], "'@x,'+abc,");
assert.ok(csv.endsWith("\r\n"));
console.log("lead-export selfcheck ok");
