import assert from "node:assert/strict";
import { chatCacheRouting, chatSessionId } from "./openrouter-cache.ts";

// Sticky routing only works with default routing: never sort/order.
const routing = chatCacheRouting({ conversationId: "conv_abc123", userId: "user1" });
assert.deepEqual(routing.provider, { require_parameters: true });
assert.ok(!("sort" in routing.provider) && !("order" in routing.provider));
assert.equal(routing.session_id, "leadtita:conv_abc123");
assert.equal(routing.user, "user1");
// Stable per conversation, different across conversations.
assert.equal(chatSessionId("c1"), chatSessionId("c1"));
assert.notEqual(chatSessionId("c1"), chatSessionId("c2"));
// No conversation -> no session_id (OpenRouter hashes the opening messages).
assert.equal("session_id" in chatCacheRouting({ userId: "u" }), false);
assert.equal("user" in chatCacheRouting({}), false);
// Max 256 chars.
assert.ok(chatSessionId("x".repeat(500)).length <= 256);
console.log("openrouter-cache selfcheck ok");
