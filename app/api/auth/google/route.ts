import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { supportBlocked } from "@/lib/server/support-mode";

const stateCookie = "leadta_google_state";
const verifierCookie = "leadta_google_verifier";
const localeCookie = "leadta_google_locale";
const nextCookie = "leadta_google_next";
const inviteCookie = "leadta_google_invite";
const oauthCookieMaxAge = 600;

/** Same-origin relative return path ("/…", never "//…", backslashes or control chars); "" otherwise. */
function safeNextPath(value: string | null) {
  return value && value.length <= 2000 && value.startsWith("/") && !value.startsWith("//") && !value.includes(String.fromCharCode(92)) && ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ? value : "";
}

function appOrigin() {
  const configured = process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : "http://localhost:3000");
  const url = new URL(configured);
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("APP_URL must use HTTPS.");
  return url.origin;
}

function setOauthCookie(response: NextResponse, name: string, value: string, secure: boolean) {
  response.cookies.set(name, value, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: oauthCookieMaxAge,
  });
}

export async function GET(request: NextRequest) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  const origin = appOrigin();
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return NextResponse.redirect(new URL("/login?authError=google", origin));

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const locale = request.nextUrl.searchParams.get("locale") === "en" ? "en" : "es";
  const redirectUri = new URL("/api/auth/google/callback", origin).toString();
  const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  const secure = origin.startsWith("https://");
  setOauthCookie(response, stateCookie, state, secure);
  setOauthCookie(response, verifierCookie, verifier, secure);
  setOauthCookie(response, localeCookie, locale, secure);
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  if (next) setOauthCookie(response, nextCookie, next, secure);
  // Invitación a un equipo: viaja en una cookie httpOnly (no en el state) hasta el callback.
  const invite = request.nextUrl.searchParams.get("invite")?.trim() ?? "";
  if (/^[A-Za-z0-9_-]{8,200}$/.test(invite)) setOauthCookie(response, inviteCookie, invite, secure);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
