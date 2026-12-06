/** Chat limits shared by the model call, the stored turn result and the history parser. Pure: no imports. */

/** User messages stay short (the composer enforces it). */
export const MAX_CHAT_MESSAGE_CHARS = 2000;
/** Assistant replies can be very long; they come back as history and must be stored (stored-result byte cap: leadtita-chat-turns.ts). */
export const MAX_CHAT_REPLY_CHARS = 1_000_000;

/** Route maxDuration in seconds. The 1260 s target of the exponential timeouts is capped by Vercel's 800 s maximum function duration (Pro/Enterprise, Fluid Compute). */
export const CHAT_ROUTE_MAX_DURATION_S = 800;
/** Safety margin so the stream still closes with a failure code before Vercel kills the function. */
const TURN_SAFETY_MS = 15_000;
/** Target total budget of all model attempts: 20 + 40 + 80 + 160 + 320 + 640 s = 1260 s. */
const TARGET_TURN_BUDGET_MS = 1_260_000;
/** Whole turn (all tool rounds): the 1260 s target capped by Vercel's 800 s function limit minus the safety margin. */
export const TURN_BUDGET_MS = Math.min(TARGET_TURN_BUDGET_MS, CHAT_ROUTE_MAX_DURATION_S * 1000 - TURN_SAFETY_MS);

/** One model call is not streamed, so a long answer needs minutes. First attempt 20 s; each retry after a timeout doubles it. */
export const MODEL_CALL_FIRST_TIMEOUT_MS = 20_000;
export const MODEL_CALL_MAX_ATTEMPTS = 6;
const MIN_CALL_MS = 1_000;

/** Timeout of attempt `attempt` (0-based): 20, 40, 80, 160, 320, 640 s, never past the turn's end. */
export function modelCallTimeoutMs(turnStartedAt: number, now: number, attempt = 0) {
  return Math.max(MIN_CALL_MS, Math.min(MODEL_CALL_FIRST_TIMEOUT_MS * 2 ** attempt, turnStartedAt + TURN_BUDGET_MS - now));
}

/** A new attempt only makes sense while the turn has time left for a real call. */
export function hasTimeForAnotherAttempt(turnStartedAt: number, now: number) {
  return turnStartedAt + TURN_BUDGET_MS - now > MIN_CALL_MS;
}

export function isChatContentWithinLimit(role: "user" | "assistant", content: string) {
  return content.length <= (role === "assistant" ? MAX_CHAT_REPLY_CHARS : MAX_CHAT_MESSAGE_CHARS);
}
