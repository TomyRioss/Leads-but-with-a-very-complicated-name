// Self-check: the AI provider rejecting our key/credit maps to ai_unavailable (chat) and is logged without secrets.
// Run: node --experimental-strip-types lib/server/ai-provider.selfcheck.mjs
import assert from "node:assert/strict";
import { AI_UNAVAILABLE_CODE, AiProviderUnavailableError, chatFailureCode, isAiProviderUnavailable, openRouterError } from "./ai-provider.ts";

const logged = [];
const original = console.error;
console.error = (...args) => { logged.push(args); };

// Production 2026-12-07: OpenRouter key hit its $5 total limit.
const body403 = '{"error":{"message":"Key limit exceeded (total limit). $5.01 of $5.00 used; does not reset.","code":403}}';
const err403 = openRouterError(403, body403, "leadtita_chat");
assert.ok(err403 instanceof AiProviderUnavailableError && isAiProviderUnavailable(err403));
assert.equal(chatFailureCode(err403, false), AI_UNAVAILABLE_CODE);
assert.equal(AI_UNAVAILABLE_CODE, "ai_unavailable");
assert.equal(logged.length, 1, "one server log line");
assert.equal(logged[0][0], "AI provider unavailable: key limit or credit exhausted");
assert.deepEqual(logged[0][1], { provider: "openrouter", status: 403, feature: "leadtita_chat", message: "Key limit exceeded (total limit). $5.01 of $5.00 used; does not reset." });
assert.ok(!JSON.stringify(logged).includes("Bearer"));
// Credit exhausted / bad key too.
assert.ok(openRouterError(402, '{"error":{"message":"Insufficient credits"}}', "lead_analysis") instanceof AiProviderUnavailableError);
assert.ok(openRouterError(401, "No auth", "lead_analysis") instanceof AiProviderUnavailableError);
assert.equal(logged.length, 3);
// Other statuses keep the plain error, are not logged as provider-unavailable and keep their code.
logged.length = 0;
const err500 = openRouterError(500, "boom", "leadtita_chat");
assert.ok(!(err500 instanceof AiProviderUnavailableError));
assert.equal(err500.message, "OpenRouter responded 500: boom");
assert.equal(openRouterError(429, "x".repeat(500), "f").message.length, "OpenRouter responded 429: ".length + 220);
assert.equal(logged.length, 0);
assert.equal(chatFailureCode(err500, false), "chat_failed");
assert.equal(chatFailureCode(new Error("OpenRouter responded 400: maximum context length is exceeded"), false), "context_full");
assert.equal(chatFailureCode(new Error("context_full"), false), "context_full");
assert.equal(chatFailureCode(new Error("network"), true), "aborted");
assert.equal(chatFailureCode("x", false), "chat_failed");
console.error = original;
console.log("ai-provider selfcheck ok");
