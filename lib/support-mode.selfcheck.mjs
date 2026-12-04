// Self-check for the Support Mode rules (target validation, expiry, cookie flag). No network.
// Run: node --experimental-strip-types lib/support-mode.selfcheck.mjs
import assert from "node:assert/strict";

const { SUPPORT_MODE_SECONDS, SUPPORT_FLAG_COOKIE, SUPPORT_OWNER_COOKIE, checkSupportTarget, tokenExpiry, supportSecondsLeft, supportMinutesLeft, hasCookie } =
  await import(new URL("./support-mode.ts", import.meta.url).href);

const jwt = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;

// Duration is bounded and short.
assert.equal(SUPPORT_MODE_SECONDS, 3600);

// Target validation: only regular users that are not the owner themself.
assert.equal(checkSupportTarget("o1", { id: "u1", role: "user" }), "ok");
assert.equal(checkSupportTarget("o1", { id: "u1" }), "ok");
assert.equal(checkSupportTarget("o1", { id: "o1", role: "owner" }), "self");
assert.equal(checkSupportTarget("o1", { id: "o2", role: "owner" }), "owner");

// Token expiry parsing.
assert.equal(tokenExpiry(jwt({ exp: 1_900_000_000 })), 1_900_000_000);
assert.equal(tokenExpiry(jwt({})), null);
assert.equal(tokenExpiry(jwt({ exp: "x" })), null);
assert.equal(tokenExpiry("garbage"), null);
assert.equal(tokenExpiry(""), null);

// Remaining time: capped at the max duration, never negative, 0 when unreadable.
const now = 1_800_000_000_000;
assert.equal(supportSecondsLeft(1_800_000_000 + 600, now), 600);
assert.equal(supportSecondsLeft(1_800_000_000 + 99_999, now), SUPPORT_MODE_SECONDS);
assert.equal(supportSecondsLeft(1_800_000_000 - 5, now), 0);
assert.equal(supportSecondsLeft(null, now), 0);
assert.equal(supportMinutesLeft(0), 0);
assert.equal(supportMinutesLeft(1), 1);
assert.equal(supportMinutesLeft(60), 1);
assert.equal(supportMinutesLeft(61), 2);

// Cookie presence (value must be non-empty; names must match exactly at the start of a pair).
assert.equal(hasCookie(`a=1; ${SUPPORT_OWNER_COOKIE}=tok`, SUPPORT_OWNER_COOKIE), true);
assert.equal(hasCookie(`${SUPPORT_FLAG_COOKIE}=1`, SUPPORT_FLAG_COOKIE), true);
assert.equal(hasCookie(`${SUPPORT_OWNER_COOKIE}=`, SUPPORT_OWNER_COOKIE), false);
assert.equal(hasCookie(`x_${SUPPORT_OWNER_COOKIE}=tok`, SUPPORT_OWNER_COOKIE), false);
assert.equal(hasCookie("", SUPPORT_OWNER_COOKIE), false);
assert.equal(hasCookie(null, SUPPORT_OWNER_COOKIE), false);

console.log("support-mode selfcheck ok");
