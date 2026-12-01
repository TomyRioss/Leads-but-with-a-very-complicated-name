// Selfcheck without deps: node services/whatsapp-worker/src/replies.selfcheck.mjs
import assert from 'node:assert/strict';
import { MIN_HUMAN_REPLY_DELAY_MS, nextReplyState } from './replies.mjs';

assert.equal(MIN_HUMAN_REPLY_DELAY_MS, 120_000); // = lib/lead-suite.ts

const SENT = 1_000_000;
const SEC = 1000;
/** Feeds replies (ms after the send) and returns how many events would reach the app. */
function emitted(offsets, lastSentAt = SENT, start) {
  let state = start;
  let count = 0;
  for (const offset of offsets) {
    const r = nextReplyState(state, lastSentAt, SENT + offset);
    state = r.state;
    if (r.emit) count++;
  }
  return { count, state };
}

// Bot at 30 s + human at 5 min: both reach the app; the human one closes the lead.
assert.deepEqual(emitted([30 * SEC, 5 * 60 * SEC]), { count: 2, state: true });
// Human directly at 5 min: one event.
assert.deepEqual(emitted([5 * 60 * SEC]), { count: 1, state: true });
// Two human messages in a row: only the first.
assert.deepEqual(emitted([5 * 60 * SEC, 6 * 60 * SEC]), { count: 1, state: true });
// A bot burst (30 s, 45 s, 90 s) + human: one bot event + one human event.
assert.deepEqual(emitted([30 * SEC, 45 * SEC, 90 * SEC, 10 * 60 * SEC]), { count: 2, state: true });
// Inclusive limit, same as the app: 1:59 is a bot, 2:00 is human.
assert.equal(nextReplyState(undefined, SENT, SENT + 119 * SEC).state, 'bot');
assert.equal(nextReplyState(undefined, SENT, SENT + 120 * SEC).state, true);
// No known send (older contacts.json): the reply counts as human.
assert.deepEqual(emitted([5 * SEC], null), { count: 1, state: true });
// Legacy `replied: true` stays final.
assert.deepEqual(emitted([10 * 60 * SEC], SENT, true), { count: 0, state: true });

// Follow-up sends restart the cycle (store.mjs rememberContact deletes replied[leadId]).
const SENT2 = SENT + 60 * 60 * SEC;
// Human -> new send -> human at 5 min: reported.
let s = nextReplyState(undefined, SENT, SENT + 5 * 60 * SEC).state;
assert.equal(s, true);
s = undefined;
assert.deepEqual(nextReplyState(s, SENT2, SENT2 + 5 * 60 * SEC), { emit: true, state: true });
// Bot -> new send -> bot: reported.
s = nextReplyState(undefined, SENT, SENT + 30 * SEC).state;
assert.equal(s, 'bot');
s = undefined;
assert.deepEqual(nextReplyState(s, SENT2, SENT2 + 30 * SEC), { emit: true, state: 'bot' });

console.log('replies selfcheck OK');
