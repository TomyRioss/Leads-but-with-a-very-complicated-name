import assert from "node:assert/strict";
import { describeArguments, describeResult, humanizeKey, humanizeOperation, linkify } from "./mcp-display.ts";

assert.equal(humanizeOperation("get_qr", "es"), "Obtener QR");
assert.equal(humanizeOperation("get_qr", "en"), "Get QR");
assert.equal(humanizeOperation("send_notice", "es"), "Enviar notice");
assert.equal(humanizeKey("userId", "es"), "Usuario");
assert.equal(humanizeKey("userId", "en"), "User");
assert.equal(humanizeKey("mimeType", "es"), "Tipo de archivo");
assert.equal(humanizeKey("id", "es"), "ID");

const args = describeArguments({ target: { userId: "abcdefghijklmnop1234567890" }, email: "a@b.co", dryRun: true, tags: ["x", "y"] }, "es");
assert.deepEqual(args.map((f) => [f.label, f.segments[0].text]), [["Usuario", "abcdef…7890"], ["Email", "a@b.co"], ["Dry run", "Sí"], ["Tags", "x, y"]]);

const dup = describeArguments({ from: { name: "A" }, to: { name: "B" } }, "en");
assert.deepEqual(dup.map((f) => f.label), ["From · Name", "To · Name"]);

const image = describeResult('{"url":"https://x.test/qr.png","mimeType":"image/png"}', "es");
assert.deepEqual(image.image, { src: "https://x.test/qr.png", alt: "Imagen enviada por el servidor" });
assert.deepEqual(image.fields.map((f) => [f.label, f.segments[0].href]), [["Enlace", "https://x.test/qr.png"]]);

const inline = describeResult('{"qr":"data:image/png;base64,AAAA","ok":true}', "en");
assert.equal(inline.image?.src, "data:image/png;base64,AAAA");
assert.deepEqual(inline.fields.map((f) => f.label), ["Ok"]);

assert.equal(describeResult("<img src=x onerror=alert(1)> done", "es").image, null);
assert.deepEqual(describeResult("ver https://a.test/x.", "es").text, [{ text: "ver " }, { text: "https://a.test/x", href: "https://a.test/x" }, { text: "." }]);
assert.deepEqual(linkify("javascript:alert(1)"), [{ text: "javascript:alert(1)" }]);

assert.equal(describeResult('{"error":{"message":"Sesión vencida"}}', "es", true).error, "Sesión vencida");
assert.equal(describeResult("Error: boom\n    at run (/app/x.js:10:2)", "es", true).error, null);
assert.equal(describeResult('{"code":500,"trace":[1]}', "es", true).error, null);
console.log("mcp-display selfcheck ok");
