import assert from "node:assert/strict";
import { analysisInputsChanged } from "./business-analysis-inputs.ts";

const base = { id: "aaaaaaaaaaaaaa1", name: "Acme", domain: "acme.com", summary: "s", location: "AR", country: "AR", headline: "h", valueProps: ["a", "b"], buyerSearches: ["x"], competitors: [], created: "" };

assert.equal(analysisInputsChanged(base, { ...base }), false, "sin cambios");
assert.equal(analysisInputsChanged(base, { ...base, buyerSearches: ["y", "z"] }), false, "buyerSearches no alimenta el análisis");
assert.equal(analysisInputsChanged(base, { ...base, name: " Acme " }), false, "espacios no cuentan");
for (const key of ["name", "domain", "summary", "location", "headline"]) {
  assert.equal(analysisInputsChanged(base, { ...base, [key]: `${base[key]}2` }), true, `cambia ${key}`);
}
assert.equal(analysisInputsChanged(base, { ...base, valueProps: ["a"] }), true, "menos propuestas");
assert.equal(analysisInputsChanged(base, { ...base, valueProps: ["a", "b", "c"] }), true, "más propuestas");
assert.equal(analysisInputsChanged(base, { ...base, valueProps: ["a", "c"] }), true, "otra propuesta");
console.log("business-analysis-inputs selfcheck ok");
