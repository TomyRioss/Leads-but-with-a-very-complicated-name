import assert from "node:assert/strict";
import { parseWhatsAppFormat as parse } from "./whatsapp-format.ts";

const t = (text) => ({ type: "text", text });
assert.deepEqual(parse("hola mundo"), [t("hola mundo")]);
assert.deepEqual(parse(""), []);
assert.deepEqual(parse("a *negrita* b"), [t("a "), { type: "bold", children: [t("negrita")] }, t(" b")]);
assert.deepEqual(parse("_Gracias por comunicarte con RSC Distribuidora_"), [{ type: "italic", children: [t("Gracias por comunicarte con RSC Distribuidora")] }]);
assert.deepEqual(parse("~viejo~ nuevo"), [{ type: "strike", children: [t("viejo")] }, t(" nuevo")]);
assert.deepEqual(parse("```const a = 1```"), [{ type: "mono", text: "const a = 1" }]);
assert.deepEqual(parse("```\nlinea 1\nlinea 2\n```"), [{ type: "mono", text: "linea 1\nlinea 2" }]);
assert.deepEqual(parse("usa `npm i` ya"), [t("usa "), { type: "code", text: "npm i" }, t(" ya")]);
// anidado
assert.deepEqual(parse("*hola _mundo_*"), [{ type: "bold", children: [t("hola "), { type: "italic", children: [t("mundo")] }] }]);
// puntuación pegada y saltos de línea
assert.deepEqual(parse("(*ok*), _si_.\nchau"), [t("("), { type: "bold", children: [t("ok")] }, t("), "), { type: "italic", children: [t("si")] }, t(".\nchau")]);
// sin cerrar, espacio pegado al marcador, vacío, cruce de línea: literal
for (const raw of ["*sin cerrar", "2 * 3 * 4", "** vacio **", "_uno\ndos_", "``` sin cerrar", "_ a _"]) assert.deepEqual(parse(raw), [t(raw)], raw);
// snake_case, URLs y emails intactos
for (const raw of ["mi_variable_larga", "https://x.com/_a_/b_c", "www.sitio.com/_foo_", "ana_perez@mail.com", "5*3*2"]) assert.deepEqual(parse(raw), [t(raw)], raw);
assert.deepEqual(parse("mira https://x.com/a_b_c _ya_"), [t("mira https://x.com/a_b_c "), { type: "italic", children: [t("ya")] }]);
// el cierre exige no-alfanumérico después
assert.deepEqual(parse("_a_b_"), [{ type: "italic", children: [t("a_b")] }]);
// no se interpreta HTML: queda como texto
assert.deepEqual(parse("<b>x</b>"), [t("<b>x</b>")]);
console.log("whatsapp-format selfcheck OK");
