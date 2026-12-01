// Which incoming replies the worker reports to the app. Pure: no imports, so the selfcheck runs without deps.

// Same value and rule as MIN_HUMAN_REPLY_DELAY_MS in lib/lead-suite.ts (app): a reply less than 2 minutes after
// the last send is an auto-reply/bot and does not count. Keep both in sync.
export const MIN_HUMAN_REPLY_DELAY_MS = 2 * 60_000;

/**
 * prev: stored reply state of the lead: undefined (no reply yet), 'bot' (an auto-reply was already reported),
 * true (a human reply was already reported; final).
 * Reports the first bot reply and the first human reply; drops the rest so the app is not flooded.
 */
export function nextReplyState(prev, lastSentAt, replyAt) {
  if (prev === true) return { emit: false, state: true };
  const bot = Number.isFinite(lastSentAt) && replyAt - lastSentAt < MIN_HUMAN_REPLY_DELAY_MS;
  if (bot) return { emit: prev !== 'bot', state: 'bot' };
  return { emit: true, state: true };
}
