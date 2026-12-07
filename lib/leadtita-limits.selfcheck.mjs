// Run: node --experimental-strip-types lib/leadtita-limits.selfcheck.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  CHAT_MAX_BODY_BYTES, CHAT_ROUTE_MAX_DURATION_S, completionTokenCap, CONTEXT_OVERHEAD_RESERVE, ESTIMATED_BYTES_PER_TOKEN, estimatePromptTokens, isChatContentWithinLimit,
  MAX_BATCH_LEADS, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_TURN_ACTIONS, MAX_CHAT_REPLY_CHARS, MAX_COMPLETION_TOKENS, MAX_CONTEXT_TOKENS, MAX_MCP_FOLLOWUP_CHARS, MAX_MCP_RESULT_CHARS, MAX_TOOL_RESULT_CHARS, modelCallTimeoutMs, TURN_BUDGET_MS, truncateWithMarker,
} from "./leadtita-limits.ts";

// Turn budget: Vercel Hobby's 300 s function limit minus a 20 s margin. One model call, no retry: its timeout is what is left of the turn.
assert.equal(CHAT_ROUTE_MAX_DURATION_S, 300);
assert.equal(TURN_BUDGET_MS, 280_000);
const routeSource = readFileSync(new URL("../app/api/lead-suite/chat/route.ts", import.meta.url), "utf8");
assert.match(routeSource, new RegExp(`export const maxDuration = ${CHAT_ROUTE_MAX_DURATION_S};`), "route maxDuration matches CHAT_ROUTE_MAX_DURATION_S");
const vercelConfig = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
assert.ok(!/maxDuration/.test(vercelConfig), "vercel.json has no function maxDuration override for the chat route");
assert.equal(modelCallTimeoutMs(0, 0), TURN_BUDGET_MS, "the first call gets the whole turn");
assert.equal(modelCallTimeoutMs(1_000, 1_000), TURN_BUDGET_MS);
assert.equal(modelCallTimeoutMs(0, 120_000), TURN_BUDGET_MS - 120_000, "a later tool round gets what is left");
assert.equal(modelCallTimeoutMs(0, TURN_BUDGET_MS - 500), 1_000, "never below 1 s");
assert.equal(modelCallTimeoutMs(0, TURN_BUDGET_MS + 10_000), 1_000);
const agentSource = readFileSync(new URL("./server/lead-suite-agent.ts", import.meta.url), "utf8");
assert.ok(!/MODEL_CALL_|hasTimeForAnotherAttempt|attempt/.test(agentSource.slice(agentSource.indexOf("async function callModel"), agentSource.indexOf("async function requestModel"))), "callModel has no retry loop");
assert.match(agentSource, /modelCallTimeoutMs\(turnStartedAt, Date\.now\(\)\)/);

// Context: real window 1,048,576 tokens; the budget keeps a margin under it, the completion cap fits the 280 s turn (~90 tok/s => ~25k tokens).
assert.equal(MAX_CONTEXT_TOKENS, 1_000_000);
assert.ok(MAX_CONTEXT_TOKENS < 1_048_576);
assert.equal(MAX_COMPLETION_TOKENS, 18_000);
assert.ok(MAX_COMPLETION_TOKENS / 90 < TURN_BUDGET_MS / 1000 - 60, "the completion cap is reachable inside the turn at 90 tokens/s with >= 60 s left for the prefill");
// Vercel Hobby rejects the build when any function exports maxDuration above 300.
const appRoutes = readdirSync(new URL("../app", import.meta.url), { recursive: true }).filter((f) => /(^|[\/])route\.ts$/.test(f));
for (const f of appRoutes) {
  const m = /export const maxDuration = (\d+)/.exec(readFileSync(new URL(`../app/${f}`, import.meta.url), "utf8"));
  if (m) assert.ok(Number(m[1]) >= 1 && Number(m[1]) <= 300, `${f} maxDuration ${m[1]} must be within 1..300`);
}
assert.equal(ESTIMATED_BYTES_PER_TOKEN, 2.5);
assert.equal(estimatePromptTokens(250), 100);
assert.equal(estimatePromptTokens(251), 101);
// The old estimate (1 token per byte) rejected a 250 KB prompt; now a 1 MB prompt (~400k tokens) still gets the full completion cap.
assert.equal(completionTokenCap(0), MAX_COMPLETION_TOKENS);
assert.equal(completionTokenCap(1_000_000), MAX_COMPLETION_TOKENS);
assert.equal(completionTokenCap(1_500_000), MAX_COMPLETION_TOKENS);
// Near the budget the completion shrinks to what is left; past it the turn is context_full (null).
const edgeBytes = (MAX_CONTEXT_TOKENS - CONTEXT_OVERHEAD_RESERVE - 10_000) * ESTIMATED_BYTES_PER_TOKEN;
assert.equal(completionTokenCap(edgeBytes), 10_000);
assert.equal(completionTokenCap((MAX_CONTEXT_TOKENS - CONTEXT_OVERHEAD_RESERVE - 10) * ESTIMATED_BYTES_PER_TOKEN), null);
assert.equal(completionTokenCap(MAX_CONTEXT_TOKENS * ESTIMATED_BYTES_PER_TOKEN), null);
assert.equal(completionTokenCap(10_000_000), null);

// Request body: counted in UTF-8 bytes (not chars), early Content-Length check, under Vercel's 4.5 MB payload limit.
assert.equal(CHAT_MAX_BODY_BYTES, 3_000_000);
assert.ok(CHAT_MAX_BODY_BYTES < 4_500_000);
assert.match(routeSource, /Buffer\.byteLength\(raw, "utf8"\) > MAX_BODY_BYTES\) return .*code: CONTEXT_FULL \}, \{ status: 413 \}/);
assert.match(routeSource, /request\.headers\.get\("content-length"\)\) > MAX_BODY_BYTES\) return .*code: CONTEXT_FULL \}, \{ status: 413 \}/);
assert.ok(!/raw\.length/.test(routeSource), "the route never measures the body in chars");

// Tool-result caps: built-in 120k chars, one MCP result 250k, the MCP follow-up message 500k. All inside the context budget (JSON ~2.8 bytes/token).
assert.equal(MAX_TOOL_RESULT_CHARS, 120_000);
assert.equal(MAX_MCP_RESULT_CHARS, 250_000);
assert.equal(MAX_MCP_FOLLOWUP_CHARS, 500_000);
assert.ok(MAX_MCP_RESULT_CHARS < MAX_MCP_FOLLOWUP_CHARS && MAX_MCP_FOLLOWUP_CHARS * 3 < CHAT_MAX_BODY_BYTES);
assert.ok(estimatePromptTokens(MAX_MCP_FOLLOWUP_CHARS) < MAX_CONTEXT_TOKENS / 4, "one follow-up never takes more than a quarter of the context");

// truncateWithMarker: untouched under the cap; over it, never longer than the cap and the model is told it was cut.
assert.equal(truncateWithMarker("abc", 3), "abc");
assert.equal(truncateWithMarker("", 10), "");
const big = "x".repeat(MAX_MCP_RESULT_CHARS + 123);
const cut = truncateWithMarker(big, MAX_MCP_RESULT_CHARS);
assert.ok(cut.length <= MAX_MCP_RESULT_CHARS, "result including the marker fits the cap");
assert.ok(cut.length > MAX_MCP_RESULT_CHARS - 300, "almost the whole cap is real content");
assert.match(cut, /\n\[truncated: showing the first \d+ of 250123 characters\./);
assert.match(cut, /Tell the user the output was cut/);
const shown = Number(/showing the first (\d+) of/.exec(cut)[1]);
assert.equal(cut.slice(0, shown), "x".repeat(shown), "the marker reports exactly how much is kept");
assert.equal(truncateWithMarker("y".repeat(1000), 1000).length, 1000, "exactly at the cap is not cut");
// A surrogate pair is never split at the cut.
for (let pad = 0; pad < 400; pad += 1) {
  const text = "a".repeat(pad) + "😀".repeat(2000);
  const out = truncateWithMarker(text, 1000);
  const body = out.slice(0, out.indexOf("\n[truncated"));
  assert.ok(!/[\ud800-\udbff]$/.test(body) && !/^[\udc00-\udfff]/.test(body.slice(pad)), `no lone surrogate (pad ${pad})`);
}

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
// The hidden user turn that feeds MCP results back is allowed MAX_MCP_FOLLOWUP_CHARS; a typed message is not.
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_MCP_FOLLOWUP_CHARS), true), true);
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_MCP_FOLLOWUP_CHARS + 1), true), false);
assert.equal(isChatContentWithinLimit("user", "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1), false), false);

console.log("leadtita-limits selfcheck ok");

// Batch limit: 45 leads/drafts per batch; a turn carries a full batch of cards plus a few other actions, and 45 cards fit the stored result.
assert.equal(MAX_BATCH_LEADS, 45);
assert.ok(MAX_CHAT_TURN_ACTIONS >= MAX_BATCH_LEADS + 5);
const toolsSource = readFileSync(new URL("./server/leadtita-tools.ts", import.meta.url), "utf8");
const turnsSource = readFileSync(new URL("./server/leadtita-chat-turns.ts", import.meta.url), "utf8");
assert.doesNotMatch(toolsSource, /slice\(0, 25\)|maxItems: 25|leads\.length > 25/, "no hardcoded 25 batch limit");
assert.match(toolsSource, /maxItems: MAX_BATCH_LEADS/);
assert.match(toolsSource, /items\.length > MAX_BATCH_LEADS\) return \{ error: batchLimitError\(\) \}/, "46 drafts => explicit tool error, 45 pass");
assert.match(toolsSource, /leads\.length > MAX_BATCH_LEADS\) return \{ error: batchLimitError\(\) \}/, "analyze_batch_pains uses the same limit");
assert.match(turnsSource, /actions\.length > MAX_CHAT_TURN_ACTIONS\) fail\("too_many_actions"\)/);
assert.match(readFileSync(new URL("../app/api/lead-suite/chat/route.ts", import.meta.url), "utf8"), /issue === "too_many_actions" \? "too_many_actions"/, "SSE failure carries too_many_actions");
for (const lang of ["es", "en"]) {
  const text = JSON.parse(readFileSync(new URL(`../messages/lead-suite-chat/${lang}.json`, import.meta.url), "utf8"));
  const message = JSON.stringify(text).match(/"too_many_actions":\s*"([^"]+)"/)?.[1];
  assert.ok(message && message.includes("{max}") && !/[—–]/.test(message), `${lang} too_many_actions message`);
}
// 45 message_suggestions cards (draft of the max 1500 chars + pain sources) stay far below the stored-result cap.
const card = { type: "message_suggestions", leadId: "x".repeat(15), leadName: "n".repeat(255), previouslyContacted: false, sendChannels: { whatsapp: true, email: false }, hasRecipient: { whatsapp: true, email: false }, messages: [{ channel: "whatsapp", subject: "", text: "ñ".repeat(1500) }] };
assert.ok(Buffer.byteLength(JSON.stringify({ reply: "", actions: Array.from({ length: MAX_BATCH_LEADS }, () => card) }), "utf8") < 4_000_000 / 10);
