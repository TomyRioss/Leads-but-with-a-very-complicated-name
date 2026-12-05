// Self-check for the Drive redaction rule used by owner views. No network.
// Run: node --experimental-strip-types lib/server/owner-drive-redaction.selfcheck.mjs
import assert from "node:assert/strict";

const { usesDriveContent, driveRedactionFlags } = await import(new URL("./owner-drive-redaction.ts", import.meta.url).href);

assert.equal(usesDriveContent({ actions: [{ type: "drive_file", name: "a.csv" }] }), true);
assert.equal(usesDriveContent({ actions: [{ type: "message_suggestions" }] }), false);
assert.equal(usesDriveContent(null), false);
assert.equal(usesDriveContent({ actions: "x" }), false);

const flags = driveRedactionFlags([
  { role: "user", content: "hola" },
  { role: "assistant", content: "hola!" },
  { role: "user", content: "mirá", attachments: [{ name: "d.csv", size: 0 }] },
  { role: "assistant", content: "resumen del archivo" },
  { role: "assistant", content: "otro", actions: [{ type: "drive_file", name: "x" }] },
  { role: "user", content: "gracias", attachments: [{ name: "p.pdf", size: 120 }] },
  { role: "assistant", content: "de nada" },
]);
assert.deepEqual(flags, [false, false, false, true, true, false, false]);
console.log("owner-drive-redaction selfcheck OK");
