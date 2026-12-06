// Run: node --experimental-strip-types lib/leadtita-limits.selfcheck.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHAT_ROUTE_MAX_DURATION_S, hasTimeForAnotherAttempt, isChatContentWithinLimit, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_REPLY_CHARS, MODEL_CALL_FIRST_TIMEOUT_MS, MODEL_CALL_MAX_ATTEMPTS, modelCallTimeoutMs, TURN_BUDGET_MS } from "./leadtita-limits.ts";

// Exponential schedule: 20, 40, 80, 160, 320, 640 s (sum 1260 s) when the turn has time left.
assert.equal(MODEL_CALL_FIRST_TIMEOUT_MS, 20_000);
assert.equal(MODEL_CALL_MAX_ATTEMPTS, 6);
const FAR_END = Number.MAX_SAFE_INTEGER / 4; // turn budget not binding
const schedule = Array.from({ length: MODEL_CALL_MAX_ATTEMPTS }, (_, attempt) => modelCallTimeoutMs(FAR_END, FAR_END, attempt) );
assert.deepEqual(schedule.map((ms) => ms / 1000), [20, 40, 80, 160, 320, 640].map((s) => Math.min(s, TURN_BUDGET_MS / 1000)));
assert.equal(20_000 * (2 ** MODEL_CALL_MAX_ATTEMPTS - 1), 1_260_000, "uncapped target budget is 1260 s");

// Turn budget: 1260 s target capped by Vercel's 800 s function limit minus a 15 s margin.
assert.equal(CHAT_ROUTE_MAX_DURATION_S, 800);
assert.equal(TURN_BUDGET_MS, 785_000);
assert.ok(TURN_BUDGET_MS <= 1_260_000 && TURN_BUDGET_MS < CHAT_ROUTE_MAX_DURATION_S * 1000, "the turn ends before the route maxDuration");
const routeSource = readFileSync(new URL("../app/api/lead-suite/chat/route.ts", import.meta.url), "utf8");
assert.match(routeSource, new RegExp(`export const maxDuration = ${CHAT_ROUTE_MAX_DURATION_S};`), "route maxDuration matches CHAT_ROUTE_MAX_DURATION_S");
const vercelConfig = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
assert.ok(!/maxDuration/.test(vercelConfig), "vercel.json has no function maxDuration override for the chat route");

// Each attempt is clamped to what is left of the turn (never below 1 s).
assert.equal(modelCallTimeoutMs(0, 0), 20_000);
assert.equal(modelCallTimeoutMs(0, 0, 5), 640_000);
assert.equal(modelCallTimeoutMs(0, 620_000, 5), TURN_BUDGET_MS - 620_000);
assert.equal(modelCallTimeoutMs(0, 700_000, 3), TURN_BUDGET_MS - 700_000);
assert.equal(modelCallTimeoutMs(0, TURN_BUDGET_MS + 10_000, 0), 1_000);
assert.equal(modelCallTimeoutMs(1_000, 1_000, 0), 20_000);
// With sequential attempts the clamped timeouts never overrun the budget: 20+40+80+160+320 = 620 s, then 165 s left for the 6th.
let elapsed = 0;
for (let attempt = 0; attempt < MODEL_CALL_MAX_ATTEMPTS; attempt += 1) elapsed += modelCallTimeoutMs(0, elapsed, attempt);
assert.equal(elapsed, TURN_BUDGET_MS);
assert.equal(hasTimeForAnotherAttempt(0, 0), true);
assert.equal(hasTimeForAnotherAttempt(0, TURN_BUDGET_MS), false);
assert.equal(hasTimeForAnotherAttempt(0, TURN_BUDGET_MS - 1_000), false);
assert.equal(hasTimeForAnotherAttempt(0, TURN_BUDGET_MS - 1_001), true);

// Caps: replies up to 1,000,000 chars; the stored result (4,000,000 bytes) and migration agree.
assert.equal(MAX_CHAT_REPLY_CHARS, 1_000_000);
assert.match(readFileSync(new URL("./server/leadtita-chat-turns.ts", import.meta.url), "utf8"), /const MAX_RESULT_BYTES = 4_000_000;/);
assert.match(readFileSync(new URL("../pb_migrations/1798200000_leadtita_chat_turns_result_4mb.js", import.meta.url), "utf8"), /maxSize = 4000000[\s\S]*maxSize = 500000/);
// A 1M-char reply of 3-byte characters (worst realistic case) still fits the stored-result cap.
assert.ok(MAX_CHAT_REPLY_CHARS * 3 < 4_000_000);

// Regression: an assistant reply over 2000 chars came back as history and the server rejected the next message.
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_CHAT_MESSAGE_CHARS)), true);
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1)), false);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(52_695)), true);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(MAX_CHAT_REPLY_CHARS)), true);
assert.equal(isChatContentWithinLimit("assistant", "x".repeat(MAX_CHAT_REPLY_CHARS + 1)), false);

console.log("leadtita-limits selfcheck ok");
