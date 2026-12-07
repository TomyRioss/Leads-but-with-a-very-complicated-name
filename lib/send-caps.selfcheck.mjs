// Run: node --experimental-strip-types lib/send-caps.selfcheck.mjs
// Topes de envío (puro): cuánto entra y qué tope limita, validación del PATCH del dueño, códigos de error, líneas del medidor
// y tope mensual de WhatsApp VERSÁTIL por plan (200, 501, 11029...): getPlanLimits es la única fuente (lib/membership.ts).
import assert from "node:assert/strict";
import { accountKey, capOverflow, capRoom, cleanCap, hasCaps, isSendCapCode, meterLines, parseSendLimitsPatch, SEND_CAP_MAX, sendCapCode, sendCapText } from "./send-caps.ts";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, next) { if (s.startsWith("@/")) return next(${JSON.stringify(new URL("../", import.meta.url).href)} + s.slice(2) + ".ts", c); return next(s, c); }`)}`);
const { resolveEntitlements } = await import("./membership.ts");

// ---- capRoom: el tope que menos deja es el que manda ----
const none = { accountDaily: 0, sellerDaily: 0, sellerMonthly: 0 };
assert.deepEqual(capRoom(none, { accountToday: 99, sellerToday: 99, sellerMonth: 99 }), { room: Infinity, kind: null }, "sin topes no hay límite");
assert.equal(hasCaps(none), false);
assert.deepEqual(capRoom({ accountDaily: 30, sellerDaily: 0, sellerMonthly: 0 }, { accountToday: 25, sellerToday: 0, sellerMonth: 0 }), { room: 5, kind: "account_daily" });
assert.deepEqual(capRoom({ accountDaily: 0, sellerDaily: 10, sellerMonthly: 100 }, { accountToday: 0, sellerToday: 4, sellerMonth: 99 }), { room: 1, kind: "seller_monthly" });
assert.deepEqual(capRoom({ accountDaily: 50, sellerDaily: 10, sellerMonthly: 100 }, { accountToday: 40, sellerToday: 2, sellerMonth: 2 }), { room: 8, kind: "seller_daily" });
assert.deepEqual(capRoom({ accountDaily: 5, sellerDaily: 5, sellerMonthly: 5 }, { accountToday: 5, sellerToday: 5, sellerMonth: 5 }), { room: 0, kind: "account_daily" }, "a igualdad, el de la cuenta primero");
assert.equal(capRoom({ accountDaily: 5, sellerDaily: 0, sellerMonthly: 0 }, { accountToday: 9, sellerToday: 0, sellerMonth: 0 }).room, 0, "pasado del tope = 0, nunca negativo");

// ---- capOverflow: verificación posterior a reservar ----
assert.equal(capOverflow({ accountDaily: 10, sellerDaily: 0, sellerMonthly: 0 }, { accountToday: 10, sellerToday: 0, sellerMonth: 0 }), 0);
assert.equal(capOverflow({ accountDaily: 10, sellerDaily: 0, sellerMonthly: 0 }, { accountToday: 13, sellerToday: 0, sellerMonth: 0 }), 3);
assert.equal(capOverflow({ accountDaily: 10, sellerDaily: 4, sellerMonthly: 0 }, { accountToday: 11, sellerToday: 9, sellerMonth: 0 }), 5, "el tope más excedido");
assert.equal(capOverflow(none, { accountToday: 999, sellerToday: 999, sellerMonth: 999 }), 0);

// ---- cleanCap ----
assert.deepEqual([cleanCap(12), cleanCap("7"), cleanCap(0), cleanCap(-3), cleanCap("x"), cleanCap(null), cleanCap(undefined), cleanCap(2.9), cleanCap(SEND_CAP_MAX * 5)], [12, 7, 0, 0, 0, 0, 0, 2, SEND_CAP_MAX]);

// ---- Códigos de error: traducibles y con el tope que se alcanzó ----
assert.equal(sendCapCode("whatsapp", "account_daily"), "send_cap_whatsapp_account_daily");
assert.equal(sendCapCode("email", "seller_monthly"), "send_cap_email_seller_monthly");
for (const code of ["send_cap_email_account_daily", "send_cap_whatsapp_seller_daily", "send_cap_email_seller_monthly"]) assert.equal(isSendCapCode(code), true);
for (const code of ["send_cap_sms_seller_daily", "send_cap_email_other", "whatsapp_monthly_limit", "", null, undefined, 3]) assert.equal(isSendCapCode(code), false);
assert.match(sendCapText("send_cap_whatsapp_seller_monthly"), /WhatsApp.*monthly limit/);
assert.match(sendCapText("send_cap_email_account_daily"), /Gmail.*daily limit of this account/);

// ---- Cuenta de envío del contador ----
assert.equal(accountKey({ personal: false, userId: "owner0000000001", businessId: "biz000000000001" }), "b:biz000000000001");
assert.equal(accountKey({ personal: false, userId: "owner0000000001" }), "b:owner0000000001", "dato anterior a los negocios");
assert.equal(accountKey({ personal: true, userId: "seller000000001", businessId: undefined }), "u:seller000000001");

// ---- PATCH del dueño: enteros 0..máximo, 0 = sin tope ----
assert.deepEqual(parseSendLimitsPatch({ account: { gmail: 40, whatsapp: 0 } }), { account: { gmail: 40, whatsapp: 0 } });
assert.deepEqual(parseSendLimitsPatch({ member: { id: "mem000000000001", gmail: { daily: 5, monthly: 100 }, whatsapp: { daily: 0 } } }), { member: { id: "mem000000000001", caps: { gmail: { daily: 5, monthly: 100 }, whatsapp: { daily: 0 } } } });
for (const bad of [null, [], "x", {}, { account: {} }, { account: { gmail: -1 } }, { account: { gmail: 1.5 } }, { account: { whatsapp: "5" } }, { account: { gmail: SEND_CAP_MAX + 1 } }, { account: [1] },
  { member: { id: "short", gmail: { daily: 1 } } }, { member: { id: "mem000000000001" } }, { member: { id: "mem000000000001", gmail: { daily: "1" } } }, { member: { id: "mem000000000001", gmail: 3 } }, { member: "x" }, { other: 1 }]) {
  assert.equal(parseSendLimitsPatch(bad), null, JSON.stringify(bad));
}

// ---- Líneas del medidor ----
assert.deepEqual(meterLines(undefined), []);
assert.deepEqual(meterLines({ business: { today: 30, cap: 0 }, own: null, seller: null }), [{ key: "accountToday", values: { count: 30 } }]);
assert.deepEqual(meterLines({ business: { today: 30, cap: 50 }, own: { today: 2 }, seller: { today: 3, month: 40, dailyCap: 10, monthlyCap: 100 } }), [
  { key: "accountTodayCap", values: { count: 30, cap: 50 } },
  { key: "ownToday", values: { count: 2 } },
  { key: "sellerDaily", values: { used: 3, cap: 10 } },
  { key: "sellerMonthly", values: { used: 40, cap: 100 } },
]);
assert.deepEqual(meterLines({ business: { today: 1, cap: 0 }, own: null, seller: { today: 3, month: 40, dailyCap: 0, monthlyCap: 100 } }).map((line) => line.key), ["accountToday", "sellerMonthly"], "solo se muestran los topes que existen");

// ---- Tope mensual de WhatsApp por cuenta: cualquier valor del plan (el worker no tiene ninguno fijo) ----
for (const monthly of [200, 300, 501, 11029]) {
  assert.equal(resolveEntitlements({ plan_id: "custom", custom_limits: { whatsappMonthly: monthly } }).whatsappMonthly, monthly, `plan personalizado de ${monthly}`);
}
assert.equal(resolveEntitlements({ plan_id: "growth" }).whatsappMonthly, 750, "Growth es 750 (el worker ya no lo corta a 500)");
assert.equal(resolveEntitlements({ plan_id: "starter" }).whatsappMonthly, 150);
assert.equal(resolveEntitlements(null).whatsappMonthly, 100, "sin plan: el tope de la cuenta gratis");
assert.equal(resolveEntitlements({ plan_id: "growth", custom_limits: { whatsappMonthly: 501 } }).whatsappMonthly, 501, "el override por cuenta gana al plan");

console.log("send-caps (pure) selfcheck ok");
