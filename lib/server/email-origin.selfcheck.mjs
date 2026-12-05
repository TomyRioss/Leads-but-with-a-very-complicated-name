// Run: node --experimental-strip-types lib/server/email-origin.selfcheck.mjs
// appOrigin(): el link de invitación (y de todo mail) nunca apunta a localhost en Vercel; en local respeta APP_URL.
import assert from "node:assert/strict";
import { register } from "node:module";

const root = new URL("../../", import.meta.url).href;
const stubs = {
  "@/lib/server/email-templates": "export const renderFeedbackHtml = 0, renderFeedbackThanksEmail = 0, renderLeadSuiteWeeklyReportEmail = 0, renderPasswordResetEmail = 0, renderSubscriptionReceiptEmail = 0, renderTeamInviteEmail = 0, renderVerificationEmail = 0, renderWelcomeEmail = 0;",
  "@/lib/server/receipt-pdf": "export const renderReceiptPdf = 0;",
  "@/lib/server/pocketbase": "export const pocketBaseFetch = async () => ({});",
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  return next(specifier, context);
}`;
register("data:text/javascript," + encodeURIComponent(hooks));
const { appOrigin } = await import(new URL("./email.ts", import.meta.url).href);

const set = (appUrl, vercel) => {
  for (const [key, value] of [["APP_URL", appUrl], ["VERCEL", vercel]]) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
};

set(undefined, "1");
assert.equal(appOrigin(), "https://leadta.app", "Vercel sin APP_URL");
set("http://localhost:3000", "1");
assert.equal(appOrigin(), "https://leadta.app", "Vercel con APP_URL de localhost");
set("https://leadta.app/", "1");
assert.equal(appOrigin(), "https://leadta.app");
set("http://localhost:3100", undefined);
assert.equal(appOrigin(), "http://localhost:3100", "local respeta APP_URL");
set(undefined, undefined);
assert.equal(appOrigin(), "http://localhost:3000", "local sin APP_URL");
set("http://evil.example.com", undefined);
assert.throws(() => appOrigin(), /HTTPS/);
console.log("email-origin selfcheck ok");
