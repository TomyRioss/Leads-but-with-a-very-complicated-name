// Run: node --experimental-strip-types lib/mcp-marketplace-tools.selfcheck.mjs
// Checks of the curated reference tools: only catalog connectors, unique ids, and a name + description in every language.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MCP_MARKETPLACE } from "./mcp-marketplace.ts";
import { MCP_REFERENCE_TOOLS, referenceToolsFor } from "./mcp-marketplace-tools.ts";

const catalogIds = new Set(MCP_MARKETPLACE.map((item) => item.id));
for (const id of catalogIds) assert.ok(referenceToolsFor(id).length >= 3, `conector del catálogo sin lista curada: ${id}`);
for (const locale of ["es", "en"]) {
  const itemTools = JSON.parse(readFileSync(new URL(`../messages/connectors/${locale}.json`, import.meta.url), "utf8")).McpMarketplace.itemTools ?? {};
  for (const id of Object.keys(itemTools)) assert.ok(id in MCP_REFERENCE_TOOLS, `${locale}: texto sin lista curada ${id}`);
  for (const [itemId, tools] of Object.entries(MCP_REFERENCE_TOOLS)) {
    assert.ok(catalogIds.has(itemId), `conector fuera del catálogo: ${itemId}`);
    assert.ok(tools.length >= 3, `muy corta: ${itemId}`);
    assert.ok(tools.some((tool) => tool.kind === "read"), `sin herramientas de lectura: ${itemId}`);
    const seen = new Set();
    for (const tool of tools) {
      assert.ok(!seen.has(tool.id), `repetida ${itemId}.${tool.id}`);
      seen.add(tool.id);
      assert.ok(tool.kind === "read" || tool.kind === "write", `kind ${itemId}.${tool.id}`);
      const text = itemTools[itemId]?.[tool.id];
      assert.ok(text?.name?.trim() && text?.description?.trim(), `${locale}: falta texto de ${itemId}.${tool.id}`);
      assert.ok(text.description.length <= 200 && text.name.length <= 60, `${locale}: texto largo ${itemId}.${tool.id}`);
    }
    assert.equal(Object.keys(itemTools[itemId] ?? {}).length, tools.length, `${locale}: textos de más en ${itemId}`);
  }
}
for (const bad of ["", "constructor", "__proto__", "hubspot", null]) assert.deepEqual(referenceToolsFor(bad), [], String(bad));
console.log("mcp-marketplace-tools selfcheck ok");
