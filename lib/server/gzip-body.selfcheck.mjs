// Run: node --experimental-strip-types lib/server/gzip-body.selfcheck.mjs
// Gzip request bodies: roundtrip, plain bodies still accepted, wire and decompressed caps (zip bomb), corrupt input.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { BodyTooLargeError, InvalidBodyError, readTextBody } from "./gzip-body.ts";

const limits = { maxRawBytes: 1_000_000, maxCompressedBytes: 50_000 };
const post = (body, headers = {}) => new Request("http://localhost/api", { method: "POST", body, headers });

// Roundtrip, including multi-byte text.
const payload = JSON.stringify({ conversation: { id: "c1", messages: Array.from({ length: 50 }, (_, i) => ({ i, text: "ñandú ".repeat(100) })) } });
assert.equal(await readTextBody(post(gzipSync(payload)), limits), payload);

// Plain JSON (old clients) still works; empty body reads as "".
assert.equal(await readTextBody(post(payload), limits), payload);
assert.equal(await readTextBody(new Request("http://localhost/api", { method: "POST" }), limits), "");

// Plain body over the raw cap is rejected.
await assert.rejects(readTextBody(post("x".repeat(1_000_001)), limits), BodyTooLargeError);

// Zip bomb: tiny on the wire, huge decompressed -> rejected by the decompressed cap, not buffered.
const bomb = gzipSync(Buffer.alloc(50_000_000, 0x61));
assert.ok(bomb.length < limits.maxCompressedBytes, `bomb is ${bomb.length} bytes on the wire`);
await assert.rejects(readTextBody(post(bomb), limits), BodyTooLargeError);

// Exactly at the decompressed cap passes; one byte over fails.
assert.equal((await readTextBody(post(gzipSync(Buffer.alloc(1_000_000, 0x62))), limits)).length, 1_000_000);
await assert.rejects(readTextBody(post(gzipSync(Buffer.alloc(1_000_001, 0x62))), limits), BodyTooLargeError);

// Compressed over the wire cap (incompressible data) is rejected, also when Content-Length is declared.
const noise = randomBytes(80_000);
const packed = gzipSync(noise);
assert.ok(packed.length > limits.maxCompressedBytes);
await assert.rejects(readTextBody(post(packed), limits), BodyTooLargeError);
await assert.rejects(readTextBody(post(packed, { "content-length": String(packed.length) }), limits), BodyTooLargeError);
await assert.rejects(readTextBody(post("x", { "content-length": "99999999" }), limits), BodyTooLargeError);

// Corrupt gzip (valid header, garbage after) and invalid UTF-8 are invalid bodies.
await assert.rejects(readTextBody(post(Buffer.concat([gzipSync(payload).subarray(0, 12), Buffer.from("garbage-garbage")])), limits), InvalidBodyError);
await assert.rejects(readTextBody(post(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])), limits), TypeError);

console.log("gzip-body selfcheck ok");
