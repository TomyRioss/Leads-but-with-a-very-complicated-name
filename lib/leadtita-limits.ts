/** Chat limits shared by the model call, the stored turn result and the history parser. Pure: no imports. */

/** User messages stay short (the composer enforces it). */
export const MAX_CHAT_MESSAGE_CHARS = 2000;
/** Assistant replies can be long (measured: ~50k chars in one answer); they come back as history and must be stored. The 500 KB byte cap of the stored result still applies. */
export const MAX_CHAT_REPLY_CHARS = 100_000;

/** The route's maxDuration is 300 s. One model call is not streamed, so a long answer needs minutes (measured: 13k tokens in 146 s). */
export const MODEL_CALL_TIMEOUT_MS = 240_000;
/** Whole turn (all tool rounds): ends before Vercel kills the function so the stream still closes with a failure code. */
export const TURN_BUDGET_MS = 285_000;
const MIN_CALL_MS = 1_000;

/** Timeout for the next model call: the per-call cap, never past the turn's end. */
export function modelCallTimeoutMs(turnStartedAt: number, now: number) {
  return Math.max(MIN_CALL_MS, Math.min(MODEL_CALL_TIMEOUT_MS, turnStartedAt + TURN_BUDGET_MS - now));
}

export function isChatContentWithinLimit(role: "user" | "assistant", content: string) {
  return content.length <= (role === "assistant" ? MAX_CHAT_REPLY_CHARS : MAX_CHAT_MESSAGE_CHARS);
}
