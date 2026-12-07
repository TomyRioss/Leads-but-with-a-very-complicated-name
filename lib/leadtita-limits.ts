/** Chat limits shared by the model call, the stored turn result, the history parser and the MCP result pipeline. Pure: no imports. */

/** User messages stay short (the composer enforces it). */
export const MAX_CHAT_MESSAGE_CHARS = 2000;
/** Assistant replies can be very long; they come back as history and must be stored (stored-result byte cap: leadtita-chat-turns.ts). */
export const MAX_CHAT_REPLY_CHARS = 1_000_000;

/** Leads per batch action of Leadtita (drafts per `suggest_batch_messages`, leads of an analyzed batch): one card each. */
export const MAX_BATCH_LEADS = 45;
/** Actions one chat turn may carry: a full batch of cards plus a few others (connect, confirmations). Stored result: leadtita-chat-turns.ts. */
export const MAX_CHAT_TURN_ACTIONS = MAX_BATCH_LEADS + 5;

/** Route maxDuration in seconds: Vercel's maximum on the Hobby plan (the route must export the same literal: Next needs a static value). */
export const CHAT_ROUTE_MAX_DURATION_S = 300;
/** Safety margin so the stream still closes with a failure code before Vercel kills the function. */
const TURN_SAFETY_MS = 20_000;
/** Whole turn (all tool rounds): the route's duration minus the safety margin = 280 s. */
export const TURN_BUDGET_MS = CHAT_ROUTE_MAX_DURATION_S * 1000 - TURN_SAFETY_MS;
const MIN_CALL_MS = 1_000;

/** One model call is not streamed (a long answer needs minutes) and is never retried: its timeout is what is left of the turn (min 1 s). */
export function modelCallTimeoutMs(turnStartedAt: number, now: number) {
  return Math.max(MIN_CALL_MS, turnStartedAt + TURN_BUDGET_MS - now);
}

// ---- Model context (deepseek/deepseek-v4.1-flash-1017: 1,048,576 tokens of context, 384,000 max output) ----

/** Context budget kept under the real 1,048,576-token window (4.6 % margin for the estimator and the provider's chat wrappers). */
export const MAX_CONTEXT_TOKENS = 1_000_000;
/**
 * Completion cap (reasoning included). The call is not streamed and must finish inside the 280 s turn: at the measured ~90 tokens/s that is
 * ~25k tokens, so 18k leaves ~80 s for the prompt prefill. A higher cap only lets a call run into the timeout and lose the whole answer.
 */
export const MAX_COMPLETION_TOKENS = 18_000;
export const CONTEXT_OVERHEAD_RESERVE = 4_096;
/**
 * Prompt tokens are estimated from the UTF-8 size of the request JSON. Measured on this model (usage.prompt_tokens): Spanish prose 4.1 bytes/token,
 * compact JSON 2.8, JSON escaped inside JSON 2.0, URLs 2.6, emoji text 3.2; random hex/base64 1.4-1.7 (pathological). 2.5 is conservative for real
 * chat content; a provider "context length" rejection still maps to the graceful context_full.
 */
export const ESTIMATED_BYTES_PER_TOKEN = 2.5;

export const estimatePromptTokens = (promptBytes: number) => Math.ceil(promptBytes / ESTIMATED_BYTES_PER_TOKEN);

/** max_tokens for a prompt of `promptBytes` bytes, or null when not even a short answer fits (context_full). */
export function completionTokenCap(promptBytes: number) {
  const available = MAX_CONTEXT_TOKENS - estimatePromptTokens(promptBytes) - CONTEXT_OVERHEAD_RESERVE;
  return available < 16 ? null : Math.min(MAX_COMPLETION_TOKENS, available);
}

/** Request body of the chat route, in UTF-8 bytes. Under Vercel's 4.5 MB function payload limit so the 413 context_full is ours, not the platform's. */
export const CHAT_MAX_BODY_BYTES = 3_000_000;

// ---- Tool results that flow into the model context ----

/** One built-in tool result (JSON text) in the turn's transcript. */
export const MAX_TOOL_RESULT_CHARS = 120_000;
/** One external (custom) MCP tool result, as text: cut on the server when confirmed and again by the client when fed back. */
export const MAX_MCP_RESULT_CHARS = 250_000;
/** The hidden user message that feeds a batch of MCP results back to the model (headers, bodies, footer). */
export const MAX_MCP_FOLLOWUP_CHARS = 500_000;

/** Cuts `text` to at most `maxChars` characters; the cut keeps room for a marker that tells the model the output is incomplete. */
export function truncateWithMarker(text: string, maxChars: number) {
  if (text.length <= maxChars) return text;
  const marker = (kept: number) => `\n[truncated: showing the first ${kept} of ${text.length} characters. The rest was omitted. Tell the user the output was cut and ask for a narrower query or the next page if the missing part matters.]`;
  let kept = Math.max(0, maxChars - marker(maxChars).length);
  // Never split a surrogate pair.
  const last = text.charCodeAt(kept - 1);
  if (kept > 0 && last >= 0xd800 && last <= 0xdbff) kept -= 1;
  return text.slice(0, kept) + marker(kept);
}

/** `mcpResult`: the hidden user turn that carries external MCP output (it is data, not typed by the person). */
export function isChatContentWithinLimit(role: "user" | "assistant", content: string, mcpResult = false) {
  return content.length <= (role === "assistant" ? MAX_CHAT_REPLY_CHARS : mcpResult ? MAX_MCP_FOLLOWUP_CHARS : MAX_CHAT_MESSAGE_CHARS);
}
