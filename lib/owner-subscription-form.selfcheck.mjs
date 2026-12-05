// Run: node lib/owner-subscription-form.selfcheck.mjs
// Formulario "Nueva suscripción": validación del plan custom y armado del payload (precio ARS/USD, límites, plan de catálogo vs. custom).
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../", import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, next) { if (s.startsWith("@/")) return next(${JSON.stringify(root)} + s.slice(2) + ".ts", c); return next(s, c); }`)}`);
const f = await import("./owner-subscription-form.ts");
const { planSpecSchema } = await import("./membership.ts");
const { subscriptionPlans } = await import("./plans.ts");

const base = () => ({ ...f.blankDraft(), name: "Growth 500", credits: "500", priceArs: "35000", priceUsd: "30" });
const ok = (draft, billing = "manual") => { const r = f.parseDraft(draft, billing); assert.equal(r.ok, true, JSON.stringify(r)); return r.spec; };
const bad = (draft, billing = "manual") => { const r = f.parseDraft(draft, billing); assert.equal(r.ok, false); return r.errors; };

// "Growth pero con 500 leads a $35.000" (USD de referencia) -> spec en ARS válido para la API.
const spec = ok(base());
assert.deepEqual([spec.name, spec.credits, spec.price, spec.currency, spec.priceUsd], ["Growth 500", 500, 35000, "ARS", 30]);
assert.ok(planSpecSchema.safeParse(spec).success, "el spec pasa el schema del servidor");
assert.equal(spec.limits.whatsappMonthly, 750, "desde cero: tope de Growth visible y enviado");

// "1000 mensajes/mes a $150.000": plan nuevo con límite propio.
const messages = ok({ ...f.blankDraft(), name: "1000 mensajes", credits: "0", priceArs: "150000", priceUsd: "", limits: { ...f.blankDraft().limits, whatsappMonthly: "1000" } });
assert.deepEqual([messages.price, messages.currency, messages.priceUsd, messages.limits.whatsappMonthly, messages.credits], [150000, "ARS", 0, 1000, 0]);
assert.ok(planSpecSchema.safeParse(messages).success);

// Solo USD: la moneda del plan pasa a USD (manual; Mercado Pago lo rechaza).
const usd = ok({ ...base(), priceArs: "", priceUsd: "150" });
assert.deepEqual([usd.price, usd.currency, usd.priceUsd], [150, "USD", 150]);
assert.deepEqual(bad({ ...base(), priceArs: "", priceUsd: "150" }, "mercadopago"), { priceArs: "mpNeedsArs" });
assert.deepEqual(bad({ ...base(), priceArs: "", priceUsd: "" }), { priceArs: "priceRequired" });
assert.deepEqual(bad({ ...base(), priceArs: "0", priceUsd: "0" }), { priceArs: "priceRequired" });

// Campos inválidos, uno por uno.
assert.deepEqual(bad({ ...base(), name: "  " }), { name: "required" });
assert.deepEqual(bad({ ...base(), name: "x".repeat(61) }), { name: "range" });
assert.deepEqual(bad({ ...base(), credits: "" }), { credits: "required" });
assert.deepEqual(bad({ ...base(), credits: "1.5" }), { credits: "integer" });
assert.deepEqual(bad({ ...base(), credits: "-1" }), { credits: "range" });
assert.deepEqual(bad({ ...base(), credits: "2000000" }), { credits: "range" });
assert.deepEqual(bad({ ...base(), credits: "abc" }), { credits: "number" });
assert.deepEqual(bad({ ...base(), priceArs: "-5" }), { priceArs: "range" });
assert.deepEqual(bad({ ...base(), priceUsd: "x" }), { priceUsd: "number" });
assert.deepEqual(bad({ ...base(), limits: { ...base().limits, emailMonthly: "1.2" } }), { emailMonthly: "integer" });
assert.deepEqual(Object.keys(bad({ ...base(), name: "", credits: "x", limits: { ...base().limits, maxBusinesses: "-3" } })).sort(), ["credits", "maxBusinesses", "name"], "varios errores a la vez");

// Un límite vacío significa "valor del plan" y no viaja en el spec.
const sparse = ok({ ...base(), limits: { whatsappMonthly: "", emailMonthly: "", scheduledMonthly: "", maxBusinesses: "", maxTeamMembers: "7" } });
assert.deepEqual(sparse.limits, { maxTeamMembers: 7 });

// Catálogo: sin tocar nada es plan estándar; cualquier cambio lo vuelve custom.
for (const plan of subscriptionPlans) {
  assert.equal(f.isCatalogDraft(f.draftOfPlan(plan), plan.id), true, plan.id);
  assert.equal(f.isCatalogDraft({ ...f.draftOfPlan(plan), credits: String(plan.credits + 1) }, plan.id), false, plan.id + " con otros créditos");
  assert.equal(f.isCatalogDraft({ ...f.draftOfPlan(plan), priceArs: "35000" }, plan.id), false, plan.id + " con otro precio");
}
assert.equal(f.isCatalogDraft(f.draftOfPlan(subscriptionPlans[1]), "starter"), false, "Growth no es Starter");
assert.equal(f.isCatalogDraft(base(), "nope"), false);
assert.equal(f.isCatalogDraft({ ...f.draftOfPlan(subscriptionPlans[0]), name: " Starter " }, "starter"), true, "espacios del nombre no cuentan");

// Plantilla / suscripción guardada -> borrador (0 se muestra vacío para no sugerir un precio).
const fromStored = f.draftOfValues({ name: "Agencia", credits: 500, priceArs: 0, priceUsd: 100, limits: { whatsappMonthly: 2000 } });
assert.deepEqual([fromStored.priceArs, fromStored.priceUsd, fromStored.limits.whatsappMonthly, fromStored.limits.emailMonthly], ["", "100", "2000", ""]);
console.log("owner-subscription-form selfcheck ok");
