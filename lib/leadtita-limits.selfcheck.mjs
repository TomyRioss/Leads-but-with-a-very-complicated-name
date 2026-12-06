// Run: node --experimental-strip-types lib/leadtita-limits.selfcheck.mjs
import assert from "node:assert/strict";
import { isChatContentWithinLimit, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_REPLY_CHARS, MODEL_CALL_TIMEOUT_MS, modelCallTimeoutMs, TURN_BUDGET_MS } from "./leadtita-limits.ts";

// Regression: a long answer (measured 27k chars in 46 s, 52k chars in 146 s) was aborted by a fixed 45 s timeout.
assert.ok(MODEL_CALL_TIMEOUT_MS >= 180_000, "one model call must outlast a very long answer");
assert.ok(TURN_BUDGET_MS < 300_000, "the turn ends before the route maxDuration (300 s)");
assert.equal(modelCallTimeoutMs(0, 0), MODEL_CALL_TIMEOUT_MS);
// Later rounds are clamped to what is left of the turn, never below 1 s and never above the per-call cap.
assert.equal(modelCallTimeoutMs(0, 200_000), TURN_BUDGET_MS - 200_000);
assert.equal(modelCallTimeoutMs(0, TURN_BUDGET_MS + 10_000), 1_000);
assert.ok(modelCallTimeoutMs(1_000, 1_000) <= MODEL_CALL_TIMEOUT_MS);

// Regression: an assistant reply over 2000 chars came back as history and the server rejected the next message.
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_CHAT_MESSAGE_CHARS)), true);
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1)), false);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(52_695)), true);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(MAX_CHAT_REPLY_CHARS)), true);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(MAX_CHAT_REPLY_CHARS + 1)), false);

console.log("leadtita-limits selfcheck ok");
