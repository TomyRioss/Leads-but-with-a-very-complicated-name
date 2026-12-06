// Run: node --experimental-strip-types lib/leadtita-conversation-shape.selfcheck.mjs
// Stored Leadtita conversations: 1000 messages, 20 MB column, newest message never dropped for size alone.
import assert from "node:assert/strict";
import { ConversationTooLargeError, MAX_MESSAGES_BYTES, MAX_STORED_MESSAGES, cleanConversation } from "./leadtita-conversation-shape.ts";

assert.equal(MAX_STORED_MESSAGES, 1000);
assert.equal(MAX_MESSAGES_BYTES, 20_000_000);

const make = (messages, extra) => ({ id: "c1", title: "t", updatedAt: 1, messages, extra });
const msg = (i, size = 10) => ({ id: i, role: "assistant", content: "x".repeat(size) });

// Keeps the last 1000 messages.
const many = cleanConversation(make(Array.from({ length: 1200 }, (_, i) => msg(i))));
assert.equal(many.messages.length, 1000);
assert.equal(many.messages[0].id, 200);
assert.equal(many.messages.at(-1).id, 1199);

// Huge replies (1M chars) fit: 10 x 1M chars all kept.
const big = cleanConversation(make(Array.from({ length: 10 }, (_, i) => msg(i, 1_000_000))));
assert.equal(big.messages.length, 10);

// Over 20 MB: oldest dropped until it fits; newest kept.
const over = cleanConversation(make(Array.from({ length: 25 }, (_, i) => msg(i, 1_000_000))));
assert.ok(over.messages.length < 25 && over.messages.length >= 18);
assert.equal(over.messages.at(-1).id, 24);
assert.ok(Buffer.byteLength(JSON.stringify(over.messages)) <= MAX_MESSAGES_BYTES);

// Multi-byte text is counted in bytes, not chars.
const utf = cleanConversation(make(Array.from({ length: 10 }, (_, i) => msg(i, 1)).map((m, i) => ({ ...m, content: "ñ".repeat(i === 9 ? 5_000_000 : 3_000_000) }))));
assert.ok(Buffer.byteLength(JSON.stringify(utf.messages)) <= MAX_MESSAGES_BYTES);
assert.equal(utf.messages.at(-1).id, 9);

// Newest message is never dropped for size unless it alone exceeds the cap.
const lone = cleanConversation(make([msg(0, 19_000_000)]));
assert.equal(lone.messages.length, 1);
const keepsNewest = cleanConversation(make([msg(0, 19_000_000), msg(1, 19_000_000)]));
assert.deepEqual(keepsNewest.messages.map((m) => m.id), [1]);
assert.throws(() => cleanConversation(make([msg(0, 10), msg(1, 20_000_001)])), ConversationTooLargeError);

// Shape errors and extra cap.
assert.equal(cleanConversation(null), null);
assert.equal(cleanConversation(make([])), null);
assert.equal(cleanConversation({ id: "bad id!", messages: [msg(0)] }), null);
assert.throws(() => cleanConversation(make([msg(0)], { blob: "x".repeat(500_001) })), ConversationTooLargeError);

console.log("leadtita-conversation-shape selfcheck ok");
