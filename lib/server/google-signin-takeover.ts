import { randomBytes } from "node:crypto";

/**
 * Fields for the PATCH applied to an existing account found by email at Google sign-in.
 * Unverified account: it may have been pre-registered by an attacker with their own password and phone,
 * so the credentials are rotated (new random password also rotates tokenKey and invalidates sessions)
 * and the phone is cleared so the real owner goes through the phone step.
 * Verified account: no changes (null).
 */
export function googleSigninTakeoverPatch(user: { verified?: boolean }, makeSecret: () => string = () => randomBytes(48).toString("base64url")): Record<string, unknown> | null {
  if (user.verified) return null;
  const password = makeSecret();
  return { verified: true, password, passwordConfirm: password, phone: "" };
}
