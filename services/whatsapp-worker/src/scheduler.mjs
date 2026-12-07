// "Programados" clock: every minute asks the Next.js app to send the scheduled messages that are due.
// One call at a time (the next tick waits for the previous one), so the app's dispatcher never runs twice at once.
// Every ~10 minutes it also asks the app to create the automatic follow-ups that are about to go out (Lead Suite "Seguimiento automático").
import { config, logger } from './config.mjs';

const INTERVAL_MS = 60_000;
const TIMEOUT_MS = 290_000; // the app route allows 300 s
const FOLLOWUPS_EVERY_MS = 10 * 60_000;
const dispatchUrl = new URL('/api/scheduled/dispatch', config.callbackUrl).toString();
const followupsUrl = new URL('/api/scheduled/followups', config.callbackUrl).toString();
let lastFollowupsAt = 0;
let followupsRunning = false;

let timer = null;
let stopped = false;

async function post(url, label) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.secret}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) logger.warn({ status: res.status }, `${label} failed`);
  return body;
}

// Not awaited: the follow-ups job (AI calls) must never delay the minute dispatch. One run at a time.
function runFollowupsIfDue() {
  if (followupsRunning || Date.now() - lastFollowupsAt < FOLLOWUPS_EVERY_MS) return;
  followupsRunning = true;
  lastFollowupsAt = Date.now();
  post(followupsUrl, 'followups run')
    .then((body) => { if (body.created || body.failed) logger.info(body, 'followups run'); })
    .catch((err) => logger.warn({ err: err.message }, 'followups run error'))
    .finally(() => { followupsRunning = false; });
}

async function tick() {
  timer = null;
  if (stopped) return;
  try {
    const body = await post(dispatchUrl, 'scheduled dispatch');
    if (body.sent || body.queued || body.failed || body.cancelled) logger.info(body, 'scheduled dispatch');
    runFollowupsIfDue();
  } catch (err) {
    logger.warn({ err: err.message }, 'scheduled dispatch error');
  } finally {
    if (!stopped) {
      timer = setTimeout(tick, INTERVAL_MS);
      timer.unref?.();
    }
  }
}

export function startScheduler() {
  if (timer || stopped) return;
  timer = setTimeout(tick, INTERVAL_MS);
  timer.unref?.();
}

export function stopScheduler() {
  stopped = true;
  if (timer) clearTimeout(timer);
}
