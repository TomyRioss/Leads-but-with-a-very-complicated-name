// Run: node --experimental-strip-types lib/mcp-marketplace.selfcheck.mjs
// Local-only checks of the curated MCP catalog. No network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MCP_CONNECTION_LIMIT, MCP_MARKETPLACE, MCP_MARKETPLACE_CATEGORIES, filterMcpMarketplace, findMcpMarketplaceItem, findMcpMarketplaceItemByUrl } from "./mcp-marketplace.ts";
import { normalizeCustomMcpUrl } from "./server/mcp/custom-transport.ts";

assert.equal(MCP_CONNECTION_LIMIT, 5);
assert.ok(MCP_MARKETPLACE.length >= 8);

const logoSource = readFileSync(new URL("../app/[locale]/conectores/marketplace/mcp-logo.tsx", import.meta.url), "utf8");
const ids = new Set();
const urls = new Set();
for (const item of MCP_MARKETPLACE) {
  assert.match(item.id, /^[a-z0-9]+$/, `id ${item.id}`);
  assert.ok(!ids.has(item.id), `duplicate id ${item.id}`);
  ids.add(item.id);
  assert.ok(item.name.trim().length > 0 && item.name.length <= 80, `name ${item.id}`);
  assert.ok(MCP_MARKETPLACE_CATEGORIES.includes(item.category), `category ${item.id}`);
  assert.equal("auth" in item, false, `solo OAuth de un click: ${item.id}`);
  assert.equal("tokenHelp" in item, false, `sin claves manuales: ${item.id}`);
  const url = new URL(item.url);
  assert.equal(url.protocol, "https:", `https ${item.id}`);
  assert.ok(!url.search && !url.hash && !url.username && !url.password, `clean url ${item.id}`);
  assert.equal(normalizeCustomMcpUrl(item.url), item.url, `url is already normalized ${item.id}`);
  assert.ok(!urls.has(item.url), `duplicate url ${item.id}`);
  urls.add(item.url);
  assert.equal(new URL(item.source).protocol, "https:", `source ${item.id}`);
  assert.match(item.brand, /^#[0-9A-Fa-f]{6}$/, `brand ${item.id}`);
  // Logo oficial de Simple Icons: el componente existe en react-icons/si y está mapeado en mcp-logo.tsx.
  assert.ok(new RegExp(`\\b${item.logo}: Si[A-Za-z]+`).test(logoSource), `logo ${item.id}`);
}
for (const category of MCP_MARKETPLACE_CATEGORIES) assert.ok(MCP_MARKETPLACE.some((item) => item.category === category), `empty category ${category}`);
assert.ok(!/<svg|<path|dangerouslySetInnerHTML/i.test(logoSource), "sin SVG a mano");

// Solo ids del catálogo: nada arbitrario, ni siquiera heredado de Object.prototype.
assert.equal(findMcpMarketplaceItem("notion")?.url, "https://mcp.notion.com/mcp");
for (const bad of ["", "NOTION", "constructor", "__proto__", "toString", "https://evil.test/mcp", null, undefined, 7, {}]) assert.equal(findMcpMarketplaceItem(bad), null, String(bad));

// Reconocer una conexión guardada (con o sin "/" final, query o mayúsculas en el host) y rechazar el resto.
assert.equal(findMcpMarketplaceItemByUrl("https://mcp.notion.com/mcp")?.id, "notion");
assert.equal(findMcpMarketplaceItemByUrl("https://mcp.notion.com/mcp/")?.id, "notion");
assert.equal(findMcpMarketplaceItemByUrl("https://MCP.notion.com/mcp?x=1")?.id, "notion");
assert.equal(findMcpMarketplaceItemByUrl("https://mcp.calendly.com")?.id, "calendly");
assert.equal(findMcpMarketplaceItemByUrl("https://mcp.stripe.com")?.id, "stripe");
assert.equal(findMcpMarketplaceItemByUrl("https://mcp.miro.com")?.id, "miro");
for (const bad of ["https://mcp.notion.com/other", "https://evil.test/mcp", "http://mcp.notion.com/mcp", "not a url", ""]) assert.equal(findMcpMarketplaceItemByUrl(bad), null, bad);

// Búsqueda y filtro.
const names = (items) => items.map((item) => item.id);
assert.equal(filterMcpMarketplace(MCP_MARKETPLACE, "", "all").length, MCP_MARKETPLACE.length);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "  NOTION ", "all")), ["notion"]);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "", "payments")), ["stripe"]);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "notion", "payments")), []);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "agenda", "all", { calendly: "Coordiná tu AGENDA" })), ["calendly"]);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "coordina", "all", { calendly: "Coordiná tu agenda" })), ["calendly"]);
assert.deepEqual(names(filterMcpMarketplace(MCP_MARKETPLACE, "zzz", "all")), []);

// i18n: es y en cubren todas las categorías e ítems (descripción + 3 capacidades), con las mismas claves.
const read = (locale) => JSON.parse(readFileSync(new URL(`../messages/connectors/${locale}.json`, import.meta.url), "utf8")).McpMarketplace;
const es = read("es");
const en = read("en");
for (const [locale, messages] of [["es", es], ["en", en]]) {
  for (const item of MCP_MARKETPLACE) {
    assert.ok(messages.items[item.id]?.description?.length > 10, `${locale} description ${item.id}`);
    assert.equal(messages.items[item.id]?.capabilities?.length, 3, `${locale} capabilities ${item.id}`);
  }
  for (const category of MCP_MARKETPLACE_CATEGORIES) assert.ok(messages.categories[category], `${locale} category ${category}`);
  // `intro` (subtítulo de la página) sigue vigente; el modal intro se eliminó y no deben quedar sus claves (introPoints, introTitle, ...).
  assert.equal(typeof messages.intro, "string", `${locale} intro`);
  assert.ok(!Object.keys(messages).some((key) => key.startsWith("intro") && key !== "intro"), `${locale} sin claves del modal intro`);
  // Regla de producto: nada de Google Maps ni "reseñas" en la UI.
  assert.ok(!/maps|rese[ñn]a|\breviews?\b/i.test(JSON.stringify(messages)), `${locale} wording`);
}
const keys = (value, prefix = "") => Object.entries(value).flatMap(([key, child]) => child && typeof child === "object" && !Array.isArray(child) ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]).sort();
assert.deepEqual(keys(es), keys(en));

console.log("mcp-marketplace selfcheck ok");
