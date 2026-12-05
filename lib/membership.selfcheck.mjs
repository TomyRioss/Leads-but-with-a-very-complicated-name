// Run: node lib/membership.selfcheck.mjs
// Resolvedor único de límites: override del plan custom vs. fallback a las constantes del plan; validación y fechas.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../", import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, next) { if (s.startsWith("@/")) return next(${JSON.stringify(root)} + s.slice(2) + ".ts", c); return next(s, c); }`)}`);
const m = await import("./membership.ts");
const { FREE_LIMITS } = await import("./plans.ts");

// Sin plan: constantes gratis.
const free = m.resolveEntitlements(null);
assert.equal(free.hasPlan, false);
assert.equal(free.whatsappMonthly, FREE_LIMITS.whatsappMonthly);
assert.equal(free.maxBusinesses, 1);
assert.equal(free.maxTeamMembers, 200);

// Plan estándar sin override: constantes del catálogo.
const starter = m.resolveEntitlements({ plan_id: "starter", custom_limits: null });
assert.deepEqual([starter.whatsappMonthly, starter.emailMonthly, starter.scheduledMonthly, starter.maxBusinesses], [150, 150, 20, 3]);
assert.equal(m.resolveEntitlements({ plan_id: "growth", custom_limits: {} }).maxBusinesses, 5);

// Override parcial: solo cambia lo definido; el resto cae al plan.
const partial = m.resolveEntitlements({ plan_id: "starter", custom_limits: { whatsappMonthly: 999, maxBusinesses: 10 } });
assert.deepEqual([partial.whatsappMonthly, partial.emailMonthly, partial.scheduledMonthly, partial.maxBusinesses], [999, 150, 20, 10]);

// Plan custom sin overrides: caps de Growth y negocios sin tope (igual que un plan desconocido hoy).
const custom = m.resolveEntitlements({ plan_id: "custom", custom_limits: {} });
assert.deepEqual([custom.whatsappMonthly, custom.maxBusinesses], [750, Infinity]);
// Con overrides y sin tope explícito (>= LIMIT_MAX).
const open = m.resolveEntitlements({ plan_id: "custom", custom_limits: { emailMonthly: m.LIMIT_MAX, maxBusinesses: m.LIMIT_MAX, maxTeamMembers: 5, scheduledMonthly: 0 } });
assert.deepEqual([open.emailMonthly, open.maxBusinesses, open.maxTeamMembers, open.scheduledMonthly], [Infinity, Infinity, 5, 0]);
// 0 es un override válido (no cae al plan).
assert.equal(m.resolveEntitlements({ plan_id: "growth", custom_limits: { whatsappMonthly: 0 } }).whatsappMonthly, 0);
// El tope de equipo nunca supera el máximo global.
assert.equal(m.resolveEntitlements({ plan_id: "custom", custom_limits: { maxTeamMembers: m.LIMIT_MAX } }).maxTeamMembers, 200);

// JSON basura o texto: se ignora lo inválido, nunca lanza.
assert.deepEqual(m.parseCustomLimits('{"whatsappMonthly": 5, "emailMonthly": -1, "x": 1}'), { whatsappMonthly: 5 });
assert.deepEqual(m.parseCustomLimits("no json"), {});
assert.deepEqual(m.parseCustomLimits([1, 2]), {});
assert.equal(m.resolveEntitlements({ plan_id: "starter", custom_limits: "{{" }).whatsappMonthly, 150);

// Validación de la asignación.
const spec = { name: "Agencia", credits: 500, price: 100, currency: "USD", limits: { whatsappMonthly: 2000 } };
assert.ok(m.assignSchema.safeParse({ userId: "abc123", kind: "custom", spec, billing: "manual" }).success);
assert.ok(m.assignSchema.safeParse({ userId: "abc123", kind: "standard", planId: "growth", billing: "mercadopago" }).success);
assert.ok(!m.assignSchema.safeParse({ userId: "abc123", kind: "standard", billing: "manual" }).success, "standard sin planId");
assert.ok(!m.assignSchema.safeParse({ userId: "abc123", kind: "custom", billing: "manual" }).success, "custom sin spec");
assert.ok(!m.assignSchema.safeParse({ userId: "abc123", kind: "custom", spec, billing: "mercadopago" }).success, "MP solo ARS");
assert.ok(m.assignSchema.safeParse({ userId: "abc123", kind: "custom", spec: { ...spec, currency: "ARS" }, billing: "mercadopago" }).success);
assert.ok(!m.assignSchema.safeParse({ userId: "a b", kind: "standard", planId: "growth", billing: "manual" }).success, "id inválido");
assert.ok(!m.assignSchema.safeParse({ userId: "abc", kind: "standard", planId: "pro", billing: "manual" }).success, "plan fuera del catálogo");
assert.ok(!m.planSpecSchema.safeParse({ ...spec, limits: { whatsappMonthly: 1.5 } }).success, "entero");
assert.ok(!m.planSpecSchema.safeParse({ ...spec, limits: { hack: 1 } }).success, "clave desconocida");
assert.ok(!m.editSchema.safeParse({}).success, "edición vacía");

// Precios ARS (cobrado) y USD (referencia).
assert.deepEqual(m.pricingOf(35000, 30), { price: 35000, currency: "ARS", priceUsd: 30 });
assert.deepEqual(m.pricingOf(0, 150), { price: 150, currency: "USD", priceUsd: 150 }, "solo USD");
assert.deepEqual(m.pricingOf(35000.4, 0), { price: 35000, currency: "ARS", priceUsd: 0 }, "ARS redondeado, sin USD");
assert.deepEqual(m.pricingOf(-5, -1), { price: 0, currency: "USD", priceUsd: 0 }, "negativos a 0");
assert.equal(m.priceArsOf({ price_ars: 25000 }), 25000);
assert.equal(m.priceArsOf({ price_ars: 0, currency: "ARS", price: 9000 }), 9000, "manual ARS sin price_ars");
assert.equal(m.priceArsOf({ price_ars: 0, currency: "USD", price: 150 }), 0, "plan en USD no cobra pesos");
assert.equal(m.priceUsdOf({ price_usd: 30, plan_id: "growth" }), 30, "valor propio primero");
assert.equal(m.priceUsdOf({ currency: "USD", price: 150, plan_id: "custom" }), 150, "plan solo USD");
assert.equal(m.priceUsdOf({ plan_id: "growth" }), 50, "catálogo cuando no hay campo (antes de migrar)");
assert.equal(m.priceUsdOf({ plan_id: "custom", price_ars: 35000 }), 0, "sin referencia = 0");
assert.ok(m.planSpecSchema.safeParse({ ...spec, currency: "ARS", price: 35000, priceUsd: 30 }).success);
assert.ok(!m.planSpecSchema.safeParse({ ...spec, priceUsd: -1 }).success, "USD negativo");
assert.ok(m.editSchema.safeParse({ planId: "custom", name: "Growth 500", price: 35000, priceUsd: 30, credits: 500 }).success);
assert.ok(!m.editSchema.safeParse({ planId: "pro" }).success, "plan fuera del catálogo");
assert.ok(!m.editSchema.safeParse({ name: "" }).success, "nombre vacío");

// Fechas: fin de mes con tope y paso de año.
assert.equal(m.toDay(m.addMonths(new Date("2026-01-31T00:00:00Z"), 1)), "2026-02-28");
assert.equal(m.toDay(m.addMonths(new Date("2026-12-15T00:00:00Z"), 1)), "2027-01-15");
assert.equal(m.pbDay("2026-12-15"), "2026-12-15 00:00:00.000Z");
assert.equal(m.pbDay(null), "");
console.log("membership selfcheck ok");
