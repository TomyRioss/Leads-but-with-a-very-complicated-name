import assert from "node:assert/strict";
import { googleSigninTakeoverPatch } from "./google-signin-takeover.ts";

assert.equal(googleSigninTakeoverPatch({ verified: true }), null);
const patch = googleSigninTakeoverPatch({ verified: false }, () => "secret-x");
assert.deepEqual(patch, { verified: true, password: "secret-x", passwordConfirm: "secret-x", phone: "" });
const undef = googleSigninTakeoverPatch({});
assert.equal(undef.verified, true);
assert.equal(undef.password, undef.passwordConfirm);
assert.ok(undef.password.length >= 60);
assert.notEqual(googleSigninTakeoverPatch({}).password, undef.password);
console.log("google-signin-takeover selfcheck ok");
