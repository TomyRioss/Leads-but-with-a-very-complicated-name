// Key derivation, versioned sealing (AAD) and signatures. No network, no database.
// Run: node --experimental-strip-types lib/server/secrets.selfcheck.mjs
import assert from "node:assert/strict";
import { createCipheriv, createHmac, randomBytes } from "node:crypto";

const LEGACY = "legacy-secret-for-selfcheck";
const A = "a".repeat(40);
const B = "b".repeat(40);
const env = (values) => {
  for (const key of ["LEADTA_APP_SECRET", "LEADTA_APP_SECRET_PREV", "EMAIL_VERIFICATION_SECRET", "POCKETBASE_SUPERUSER_PASSWORD"]) delete process.env[key];
  Object.assign(process.env, values);
};
const secrets = await import(new URL("./secrets.ts", import.meta.url).href);

// Legacy blob exactly as the old custom-connections.ts wrote it (key = HMAC(secret, label), no AAD).
function legacySeal(secret, plaintext) {
  const key = createHmac("sha256", secret).update("leadta:custom-mcp-credentials:v1").digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
}
const legacySig = (secret, label, data) => createHmac("sha256", createHmac("sha256", secret).update(label).digest()).update(data).digest("base64url");

// 1. Without LEADTA_APP_SECRET: behavior identical to before (v1 out, legacy signatures out).
env({ EMAIL_VERIFICATION_SECRET: LEGACY });
const v1 = secrets.seal("mcp-cred-enc", "hello", "row1");
assert.ok(v1.startsWith("v1."), "no app secret: legacy format keeps old deployments readable");
assert.equal(secrets.open("mcp-cred-enc", v1, "anything"), "hello");
assert.equal(secrets.signData("mcp-local-proposal", "body"), legacySig(LEGACY, "leadta:mcp-local-proposal:v1", "body"));
assert.equal(secrets.isCurrentSealed("mcp-cred-enc", v1), false);

// 2. Legacy data written by the old code is read after the new secret is set; new writes are v2 with AAD.
const oldBlob = legacySeal(LEGACY, "old-credentials");
const oldSig = legacySig(LEGACY, "leadta:mcp-oauth-code:v1", "payload");
env({ EMAIL_VERIFICATION_SECRET: LEGACY, LEADTA_APP_SECRET: A });
assert.equal(secrets.open("mcp-cred-enc", oldBlob, "row1"), "old-credentials", "legacy v1 still readable");
assert.equal(secrets.verifyData("mcp-oauth-code", "payload", oldSig), true, "live legacy token still verifies");
const v2 = secrets.seal("mcp-cred-enc", "new-credentials", "row1");
assert.match(v2, /^v2\.[0-9a-f]{12}\.[A-Za-z0-9_-]+$/);
assert.ok(!v2.includes("new-credentials"));
assert.equal(secrets.open("mcp-cred-enc", v2, "row1"), "new-credentials", "v2 round trip");
assert.equal(secrets.isCurrentSealed("mcp-cred-enc", v2), true);
assert.throws(() => secrets.open("mcp-cred-enc", v2, "row2"), "wrong AAD fails");
assert.throws(() => secrets.open("mcp-cred-enc", `${v2.slice(0, -2)}aa`, "row1"), "tampered ciphertext fails");
assert.throws(() => secrets.open("mcp-cred-enc", v2.replace(/^v2\.[0-9a-f]{12}/, "v2.000000000000"), "row1"), "unknown kid fails");
assert.throws(() => secrets.open("mcp-oauth-client", v2, "row1"), "key is bound to its purpose");
assert.notEqual(secrets.signData("mcp-oauth-code", "x"), secrets.signData("mcp-oauth-client", "x"), "purposes derive different keys");
assert.notEqual(secrets.signData("mcp-oauth-code", "payload"), oldSig, "new signatures use the new key");

// 3. Signatures: current verifies, tampering and other purposes do not.
const sig = secrets.signData("lead-suite-pending", "body");
assert.equal(secrets.verifyData("lead-suite-pending", "body", sig), true);
assert.equal(secrets.verifyData("lead-suite-pending", "body2", sig), false);
assert.equal(secrets.verifyData("owner-assistant-pending", "body", sig), false);
assert.equal(secrets.verifyData("lead-suite-pending", "body", sig.slice(1)), false);
assert.equal(secrets.verifyData("lead-suite-pending", "body", ""), false);

// 4. Rotation: A -> B with A as PREV. Old v2 data and old tokens still work; new writes use B.
env({ EMAIL_VERIFICATION_SECRET: LEGACY, LEADTA_APP_SECRET: B, LEADTA_APP_SECRET_PREV: A });
assert.equal(secrets.open("mcp-cred-enc", v2, "row1"), "new-credentials", "v2 sealed with PREV still opens");
assert.equal(secrets.verifyData("lead-suite-pending", "body", sig), true, "token signed with PREV still verifies");
assert.equal(secrets.isCurrentSealed("mcp-cred-enc", v2), false, "PREV-sealed data is flagged for re-seal");
const resealed = secrets.seal("mcp-cred-enc", secrets.open("mcp-cred-enc", v2, "row1"), "row1");
assert.equal(secrets.isCurrentSealed("mcp-cred-enc", resealed), true);
assert.notEqual(resealed.split(".")[1], v2.split(".")[1], "new kid");
// After PREV is removed, PREV-sealed data and signatures stop working (rotation really revokes).
env({ EMAIL_VERIFICATION_SECRET: LEGACY, LEADTA_APP_SECRET: B });
assert.throws(() => secrets.open("mcp-cred-enc", v2, "row1"));
assert.equal(secrets.verifyData("lead-suite-pending", "body", sig), false);
assert.equal(secrets.open("mcp-cred-enc", resealed, "row1"), "new-credentials");
assert.equal(secrets.open("mcp-cred-enc", oldBlob, "row1"), "old-credentials", "legacy still accepted until ACCEPT_LEGACY is turned off");

// 5. Misconfiguration fails loudly.
env({ LEADTA_APP_SECRET: "too-short" });
assert.throws(() => secrets.signData("mcp-oauth-code", "x"), /at least 32/);
env({});
assert.throws(() => secrets.signData("mcp-oauth-code", "x"), /No server secret/);

// 6. Fallback to POCKETBASE_SUPERUSER_PASSWORD when EMAIL_VERIFICATION_SECRET is missing.
env({ POCKETBASE_SUPERUSER_PASSWORD: "pb-password" });
assert.equal(secrets.signData("mcp-oauth-client", "d"), legacySig("pb-password", "leadta:mcp-oauth-client:v1", "d"));

console.log("secrets selfcheck ok");
