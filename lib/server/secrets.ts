import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Single place that turns the server secrets into per-purpose keys (HMAC signing and AES-256-GCM sealing).
 *
 * Secrets, in order of preference:
 *   LEADTA_APP_SECRET       current secret (>= 32 chars). Keys are HKDF-SHA256(secret, info = "leadta:<purpose>:v2").
 *   LEADTA_APP_SECRET_PREV  optional previous secret, accepted only for verifying / decrypting (rotation window).
 *   legacy secret           EMAIL_VERIFICATION_SECRET || POCKETBASE_SUPERUSER_PASSWORD, with the old per-module
 *                           derivation HMAC(secret, "leadta:<old-label>:v1"). Always accepted for verifying /
 *                           decrypting, so data written before this module existed keeps working.
 *
 * Without LEADTA_APP_SECRET nothing changes for existing deployments: signatures and ciphertexts are produced with
 * the legacy keys, exactly as before (two-step rollout: ship the code first, set the variable afterwards).
 *
 * Formats:
 *   Signatures: the token layout is unchanged (body.signature). The signature is HMAC-SHA256 with the current key;
 *               verification tries current, PREV and legacy keys, so live tokens survive both the first rollout and a rotation.
 *   Sealed data (AES-256-GCM):
 *     legacy v1: "v1.<base64url(iv|tag|ct)>"                 (no AAD, legacy key)        -> read only
 *     v2:        "v2.<kid>.<base64url(iv|tag|ct)>"           (AAD = stable record id)    -> written when LEADTA_APP_SECRET is set
 *     <kid> is a public 12-hex fingerprint of the secret, so decryption picks the right key (current or PREV) directly.
 *   Re-encryption is lazy: every write (see updateCustomMcpAuthData) seals with the current key as v2; old v1 / PREV
 *   rows are upgraded the next time they are written. isCurrentSealed() tells whether a value still needs it.
 *
 * Rotation (do NOT automate; manual steps):
 *   1. Generate a new random secret (>= 32 chars) and set it as LEADTA_APP_SECRET.
 *   2. Move the old LEADTA_APP_SECRET value to LEADTA_APP_SECRET_PREV (in the same deploy).
 *   3. Wait until old rows were rewritten (or run a re-seal script) and old tokens expired (they live minutes),
 *      then remove LEADTA_APP_SECRET_PREV.
 *   To stop accepting the legacy secret entirely, set ACCEPT_LEGACY to false after every v1 row was re-sealed.
 */

/** Flip to false once no v1 ciphertext or legacy-signed token is left. */
const ACCEPT_LEGACY = true;
const MIN_APP_SECRET = 32;
const HKDF_SALT = "leadta-secrets-v2";

type PurposeSpec = { legacyLabel: string };
const PURPOSES = {
  "mcp-cred-enc": { legacyLabel: "leadta:custom-mcp-credentials:v1" },
  "mcp-oauth-client": { legacyLabel: "leadta:mcp-oauth-client:v1" },
  "mcp-oauth-code": { legacyLabel: "leadta:mcp-oauth-code:v1" },
  "mcp-custom-oauth-state": { legacyLabel: "leadta:custom-mcp-oauth-state:v1" },
  "mcp-local-proposal": { legacyLabel: "leadta:mcp-local-proposal:v1" },
  "lead-suite-pending": { legacyLabel: "leadta:lead-suite-pending-change:v1" },
  "owner-assistant-pending": { legacyLabel: "leadta:owner-assistant-pending-change:v1" },
} as const satisfies Record<string, PurposeSpec>;
export type SecretPurpose = keyof typeof PURPOSES;

type KeyEntry = { kid: string; key: Buffer };

function appSecret(name: "LEADTA_APP_SECRET" | "LEADTA_APP_SECRET_PREV") {
  const value = process.env[name]?.trim();
  if (!value) return null;
  if (value.length < MIN_APP_SECRET) throw new Error(`${name} must be at least ${MIN_APP_SECRET} characters.`);
  return value;
}

const legacySecret = () => process.env.EMAIL_VERIFICATION_SECRET || process.env.POCKETBASE_SUPERUSER_PASSWORD || null;
const hkdf = (secret: string, info: string, length: number) => Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, info, length));

function derived(secret: string, purpose: SecretPurpose): KeyEntry {
  return { kid: hkdf(secret, "leadta:kid", 6).toString("hex"), key: hkdf(secret, `leadta:${purpose}:v2`, 32) };
}

function legacyEntry(purpose: SecretPurpose): KeyEntry | null {
  const secret = legacySecret();
  return secret ? { kid: "legacy", key: createHmac("sha256", secret).update(PURPOSES[purpose].legacyLabel).digest() } : null;
}

/** Key used to sign and to seal new data: LEADTA_APP_SECRET when set, otherwise the legacy key (unchanged behavior). */
function currentEntry(purpose: SecretPurpose): KeyEntry {
  const secret = appSecret("LEADTA_APP_SECRET");
  if (secret) return derived(secret, purpose);
  const legacy = legacyEntry(purpose);
  if (!legacy) throw new Error("No server secret configured (set LEADTA_APP_SECRET).");
  return legacy;
}

/** Every key a signature may have been made with: current, previous, legacy (deduplicated). */
function verifyEntries(purpose: SecretPurpose): KeyEntry[] {
  const entries = [currentEntry(purpose)];
  const prev = appSecret("LEADTA_APP_SECRET_PREV");
  if (prev) entries.push(derived(prev, purpose));
  const legacy = ACCEPT_LEGACY ? legacyEntry(purpose) : null;
  if (legacy) entries.push(legacy);
  return entries.filter((entry, index) => entries.findIndex((other) => other.key.equals(entry.key)) === index);
}

// ---------- Signatures ----------

/** base64url HMAC-SHA256 of `data` with the current key for the purpose. */
export function signData(purpose: SecretPurpose, data: string) {
  return createHmac("sha256", currentEntry(purpose).key).update(data).digest("base64url");
}

/** Constant-time check of a signature against the current, previous and legacy keys. */
export function verifyData(purpose: SecretPurpose, data: string, signature: string) {
  const given = Buffer.from(signature);
  let ok = false;
  for (const { key } of verifyEntries(purpose)) {
    const expected = Buffer.from(createHmac("sha256", key).update(data).digest("base64url"));
    if (expected.length === given.length && timingSafeEqual(expected, given)) ok = true;
  }
  return ok;
}

// ---------- AES-256-GCM sealing ----------

const aadBuffer = (aad: string) => Buffer.from(aad, "utf8");

/**
 * Seals `plaintext`. `aad` (additional authenticated data) is the stable id of the record that stores the value, so a
 * ciphertext copied to another row no longer decrypts. Legacy v1 is written only while LEADTA_APP_SECRET is unset.
 */
export function seal(purpose: SecretPurpose, plaintext: string, aad: string): string {
  const entry = currentEntry(purpose);
  const iv = randomBytes(12);
  const legacy = entry.kid === "legacy";
  const cipher = createCipheriv("aes-256-gcm", entry.key, iv);
  if (!legacy) cipher.setAAD(aadBuffer(aad));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const packed = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  return legacy ? `v1.${packed}` : `v2.${entry.kid}.${packed}`;
}

/** Opens v2 (current or PREV key chosen by kid, AAD enforced) or legacy v1 (no AAD). Throws on any mismatch. */
export function open(purpose: SecretPurpose, value: string, aad: string): string {
  let entry: KeyEntry | undefined;
  let packed: string;
  let useAad: boolean;
  if (value.startsWith("v2.")) {
    const [, kid, data, extra] = value.split(".");
    if (!kid || !data || extra !== undefined) throw new Error("Malformed sealed value.");
    entry = verifyEntries(purpose).find((candidate) => candidate.kid === kid);
    if (!entry) throw new Error("Sealed value uses an unknown key id.");
    packed = data;
    useAad = true;
  } else if (value.startsWith("v1.")) {
    if (!ACCEPT_LEGACY) throw new Error("Legacy sealed values are no longer accepted.");
    entry = legacyEntry(purpose) ?? undefined;
    if (!entry) throw new Error("No server secret configured (set LEADTA_APP_SECRET).");
    packed = value.slice(3);
    useAad = false;
  } else throw new Error("Unknown sealed value format.");
  const data = Buffer.from(packed, "base64url");
  if (data.length < 29) throw new Error("Sealed value is truncated.");
  const decipher = createDecipheriv("aes-256-gcm", entry.key, data.subarray(0, 12));
  if (useAad) decipher.setAAD(aadBuffer(aad));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

/** True when `value` is already sealed as v2 with the current key (nothing to upgrade on the next write). */
export function isCurrentSealed(purpose: SecretPurpose, value: string) {
  return value.startsWith(`v2.${currentEntry(purpose).kid}.`);
}
