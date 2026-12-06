import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { checkBotId } from "botid/server";
import { EXPLORE_TOKEN_COOKIE } from "@/lib/explore/types";
import { claimOnSignIn } from "@/lib/server/explore/store";
import { startSessionCookie, toUserKind, toUserRole } from "@/lib/server/auth";
import { acceptInvite } from "@/lib/server/teams/invites";
import { PocketBaseRequestError, pocketBasePublicFetch } from "@/lib/server/pocketbase";
import { findEmailUser } from "@/lib/server/email";
import { errorTranslator } from "@/lib/server/locale";
import { clientIp, rateLimited } from "@/lib/server/rate-limit";
import { verifyTurnstile } from "@/lib/server/turnstile";
import { supportBlocked } from "@/lib/server/support-mode";

const LOGIN_RATE = { max: 10, windowMs: 10 * 60_000 } as const;
const LOGIN_EMAIL_RATE = { max: 10, windowMs: 10 * 60_000 } as const;

/** BotID verdict. Only runs on Vercel (local/self-hosted builds have no BotID proxy); fails open on service errors. */
async function isBotRequest() {
  if (!process.env.VERCEL) return false;
  try {
    return (await checkBotId()).isBot;
  } catch (error) {
    console.error("Leadta login BotID check failed:", error instanceof Error ? error.message : "unknown error");
    return false;
  }
}

type AuthResponse = { token: string; record: { id: string; email: string; name?: string; credits?: number; role?: unknown; kind?: unknown; verified?: boolean } };

export async function POST(request: Request) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  const t = errorTranslator(request);
  if (rateLimited(`login:${clientIp(request)}`, LOGIN_RATE.max, LOGIN_RATE.windowMs)) {
    return NextResponse.json({ error: t("authRateLimited") }, { status: 429 });
  }
  if (await isBotRequest()) {
    return NextResponse.json({ error: t("botDetected") }, { status: 403 });
  }
  let body: { email?: unknown; password?: unknown; captcha?: unknown; invite?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: t("loginInvalidInput") }, { status: 400 });
  }
  const captcha = await verifyTurnstile(body.captcha, clientIp(request));
  if (!captcha.ok) {
    return NextResponse.json({ error: t("captchaRequired"), code: "captcha", reason: captcha.reason }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^\S+@\S+\.\S+$/.test(email) || !password || password.length > 128) {
    return NextResponse.json({ error: t("loginInvalidInput") }, { status: 400 });
  }
  if (rateLimited(`login-email:${email}`, LOGIN_EMAIL_RATE.max, LOGIN_EMAIL_RATE.windowMs)) {
    return NextResponse.json({ error: t("authRateLimited") }, { status: 429 });
  }

  try {
    const auth = await pocketBasePublicFetch<AuthResponse>("/api/collections/users/auth-with-password", {
      method: "POST",
      body: JSON.stringify({ identity: email, password }),
    });
    if (auth.record.verified !== true) {
      return NextResponse.json({ code: "EMAIL_NOT_VERIFIED", error: t("emailNotVerified") }, { status: 403 });
    }
    // Corrida de /explorar del navegador: pasa a esta cuenta, igual que en registro y Google. Nunca rompe el login.
    const kind = toUserKind(auth.record.kind);
    const exploreToken = (await cookies()).get(EXPLORE_TOKEN_COOKIE)?.value;
    const clearExplore = exploreToken ? await claimOnSignIn(exploreToken, auth.record.id, kind) : false;
    // Invitación a un equipo: suma la membresía a esta cuenta. Un fallo de la invitación nunca rompe el login (se informa en inviteError).
    const inviteToken = typeof body.invite === "string" ? body.invite.trim().slice(0, 200) : "";
    let inviteError = "";
    if (inviteToken) {
      const accepted = await acceptInvite(inviteToken, { id: auth.record.id, email: auth.record.email }).catch((acceptError) => {
        console.error("Leadta login invite failed:", acceptError instanceof Error ? acceptError.message : "unknown error");
        return { ok: false as const, code: "invite_failed" };
      });
      if (!accepted.ok) inviteError = accepted.code;
    }
    const response = NextResponse.json({
      user: { id: auth.record.id, email: auth.record.email, name: auth.record.name || "", credits: auth.record.credits ?? 0, role: toUserRole(auth.record.role), kind },
      ...(inviteToken ? { invited: !inviteError, ...(inviteError ? { inviteError } : {}) } : {}),
    });
    startSessionCookie(response, auth.token);
    if (clearExplore) response.cookies.set(EXPLORE_TOKEN_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof PocketBaseRequestError && [400, 401, 403].includes(error.status)) {
      // users.authRule = "verified = true" makes PocketBase reject unverified accounts like a wrong password,
      // so look the email up to send them to the verify step instead.
      const user = await findEmailUser(email).catch(() => null);
      if (user && user.verified !== true) {
        return NextResponse.json({ code: "EMAIL_NOT_VERIFIED", error: t("emailNotVerified") }, { status: 403 });
      }
      return NextResponse.json({ error: t("wrongCredentials") }, { status: 401 });
    }
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
}
