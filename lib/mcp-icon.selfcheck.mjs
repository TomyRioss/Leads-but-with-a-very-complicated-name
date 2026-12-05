// Run: node --experimental-strip-types lib/mcp-icon.selfcheck.mjs
// Logo y cuenta de una conexión MCP: validación, lectura de bytes y favicons del HTML (todo puro, sin red).
import assert from "node:assert/strict";
import { accountFromTokens, decodeIconDataUrl, faviconLinks, normalizeIconInput, sniffImage } from "./mcp-icon.ts";

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const dataPng = `data:image/png;base64,${png.toString("base64")}`;
assert.equal(sniffImage(png), "image/png");
assert.equal(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), null, "SVG is never accepted");
assert.equal(sniffImage(Buffer.from([0, 0, 1, 0, 1, 0])), "image/x-icon");
assert.equal(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");

assert.equal(decodeIconDataUrl(dataPng)?.type, "image/png");
assert.equal(decodeIconDataUrl(`data:image/jpeg;base64,${png.toString("base64")}`), null, "declared type must match the bytes");
assert.equal(decodeIconDataUrl(`data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`), null);
assert.equal(decodeIconDataUrl(`data:image/png;base64,${"A".repeat(30_000)}`), null, "too long");

assert.deepEqual(normalizeIconInput(null), { ok: true, value: null });
assert.deepEqual(normalizeIconInput("  "), { ok: true, value: null }, "blank resets the logo");
assert.deepEqual(normalizeIconInput(dataPng), { ok: true, value: dataPng });
assert.equal(normalizeIconInput("https://cdn.example.com/logo.png").ok, true);
for (const bad of ["http://cdn.example.com/a.png", "https://u:p@cdn.example.com/a.png", "javascript:alert(1)", "data:text/html;base64,PGI+", "https://x.com/a.png#frag", 42, {}, `https://x.com/${"a".repeat(600)}`]) {
  assert.equal(normalizeIconInput(bad).ok, false, `rejects ${String(bad).slice(0, 40)}`);
}

const html = `<html><head>
<link rel="shortcut icon" href="/favicon-32.png" sizes="32x32">
<link rel='icon' href='https://cdn.example.com/icon-192.png' sizes='192x192'>
<link rel="apple-touch-icon" href="/apple.png" sizes="180x180">
<link rel="mask-icon" href="/mask.svg">
<link rel="icon" href="/logo.svg">
<link rel="icon" href="http://insecure.example.com/x.png">
<link rel="stylesheet" href="/a.css"></head></html>`;
const links = faviconLinks(html, "https://app.example.com/");
assert.ok(links.length <= 3);
assert.equal(links[0], "https://app.example.com/apple.png", "apple-touch icon (high resolution) first");
assert.equal(links[1], "https://cdn.example.com/icon-192.png");
assert.ok(links.every((url) => url.startsWith("https://") && !url.endsWith(".svg")), "https only, no SVG");

const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
assert.equal(accountFromTokens({ id_token: jwt({ email: "ana@example.com", name: "Ana" }) }), "ana@example.com");
assert.equal(accountFromTokens({ id_token: jwt({ name: "Ana" }) }), "Ana");
assert.equal(accountFromTokens({ id_token: jwt({ sub: "123" }) }), undefined);
assert.equal(accountFromTokens({ access_token: "opaque" }), undefined);
assert.equal(accountFromTokens({ id_token: "not.a.jwt" }), undefined);
assert.equal(accountFromTokens(undefined), undefined);

console.log("mcp icon selfcheck ok: image sniffing, data URL and URL validation, favicon links, account from id_token");
