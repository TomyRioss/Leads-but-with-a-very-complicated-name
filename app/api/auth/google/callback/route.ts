import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, setPendingPhoneCookie, startSessionCookie, toUserKind, toUserRole } from "@/lib/server/auth";
import { acceptInvite, peekInvite } from "@/lib/server/teams/invites";
import { sendWelcomeEmail, updateEmailUser } from "@/lib/server/email";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { googleSigninTakeoverPatch } from "@/lib/server/google-signin-takeover";
import { EXPLORE_TOKEN_COOKIE } from "@/lib/explore/types";
import { claimOnSignIn } from "@/lib/server/explore/store";
import { supportBlocked } from "@/lib/server/support-mode";

const stateCookie = "leadta_google_state";
const verifierCookie = "leadta_google_verifier";
const localeCookie = "leadta_google_locale";
const nextCookie = "leadta_google_next";
const inviteCookie = "leadta_google_invite";
const sessionDurationSeconds = 60 * 60 * 24 * 30;
const signupCredits = 50;

type GoogleProfile = { sub?: unknown; email?: unknown; email_verified?: unknown; name?: unknown };
type PocketBaseUser = { id: string; email: string; name?: string; credits?: number; role?: unknown; kind?: unknown; verified?: boolean; phone?: string; welcome_email_sent_at?: string };
type PocketBaseList = { items: PocketBaseUser[] };
type PocketBaseAuth = { token: string; record: PocketBaseUser };

function appOrigin() {
  const configured = process.env.APP_URL?.trim() || (process.env.VERCEL ? "https://leadta.app" : "http://localhost:3000");
  const url = new URL(configured);
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("APP_URL must use HTTPS.");
  return url.origin;
}

function sameState(actual: string, expected: string) {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function clearOauthCookies(response: NextResponse) {
  for (const name of [stateCookie, verifierCookie, localeCookie, nextCookie, inviteCookie]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  }
}

function clearExploreCookie(response: NextResponse) {
  response.cookies.set(EXPLORE_TOKEN_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

function errorRedirect(locale: string, inviteError = "") {
  const pathname = locale === "en" ? "/en/login" : "/login";
  const response = NextResponse.redirect(new URL(`${pathname}?authError=${inviteError ? `invite&inviteError=${encodeURIComponent(inviteError)}` : "google"}`, appOrigin()));
  clearOauthCookies(response);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: NextRequest) {
  const blocked = supportBlocked(request);
  if (blocked) return blocked;
  const origin = appOrigin();
  const locale = request.cookies.get(localeCookie)?.value === "en" ? "en" : "es";
  const code = request.nextUrl.searchParams.get("code") || "";
  const state = request.nextUrl.searchParams.get("state") || "";
  const expectedState = request.cookies.get(stateCookie)?.value || "";
  const verifier = request.cookies.get(verifierCookie)?.value || "";
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (request.nextUrl.searchParams.has("error") || !code || !state || !expectedState || !verifier || !sameState(state, expectedState) || !clientId || !clientSecret) {
    return errorRedirect(locale);
  }

  try {
    const redirectUri = new URL("/api/auth/google/callback", origin).toString();
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenResponse.ok) return errorRedirect(locale);
    const tokenPayload = await tokenResponse.json() as { access_token?: unknown };
    if (typeof tokenPayload.access_token !== "string") return errorRedirect(locale);

    const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!profileResponse.ok) return errorRedirect(locale);
    const profile = await profileResponse.json() as GoogleProfile;
    const email = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
    if (profile.email_verified !== true || typeof profile.sub !== "string" || !/^\S+@\S+\.\S+$/.test(email)) {
      return errorRedirect(locale);
    }

    const filter = `email = ${JSON.stringify(email)}`;
    const query = new URLSearchParams({ filter, perPage: "1", fields: "id,email,name,credits,role,kind,verified,phone,welcome_email_sent_at" });
    const inviteToken = request.cookies.get(inviteCookie)?.value ?? "";
    const result = await pocketBaseFetch<PocketBaseList>(`/api/collections/users/records?${query.toString()}`);
    let user = result.items[0];
    // Solo una cuenta creada en este callback es un registro: ahí se reclama la corrida anónima de /explorar.
    const isNewAccount = !user;
    if (!user) {
      // Cuenta nueva con invitación: se valida antes de crearla (un mail distinto al de la invitación por mail no entra).
      if (inviteToken) {
        const peek = await peekInvite(inviteToken);
        if (!peek.ok) return errorRedirect(locale, peek.code);
        if (peek.invite.kind === "email" && peek.invite.email && peek.invite.email.trim().toLowerCase() !== email) return errorRedirect(locale, "email_mismatch");
      }
      const password = randomBytes(48).toString("base64url");
      user = await pocketBaseFetch<PocketBaseUser>("/api/collections/users/records", {
        method: "POST",
        body: JSON.stringify({
          email,
          password,
          passwordConfirm: password,
          name: typeof profile.name === "string" ? profile.name.trim().slice(0, 120) : email.split("@")[0],
          credits: inviteToken ? 0 : signupCredits,
          ...(inviteToken ? { kind: "member" } : {}),
          emailVisibility: false,
          verified: true,
        }),
      });
    }

    // Cuenta sin verificar = posible pre-registro de un atacante: rota contraseña (invalida sesiones) y vacía su teléfono.
    const takeoverPatch = googleSigninTakeoverPatch(user);
    if (takeoverPatch) {
      user = await pocketBaseFetch<PocketBaseUser>(`/api/collections/users/records/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify(takeoverPatch),
      });
    }

    // Invitación a un equipo (cuenta nueva o existente): suma la membresía. Un fallo no corta el login; se informa en la URL final.
    let inviteError = "";
    if (inviteToken) {
      const accepted = await acceptInvite(inviteToken, { id: user.id, email }).catch((acceptError) => {
        console.error("Leadta Google invite failed:", acceptError instanceof Error ? acceptError.message : "unknown error");
        return { ok: false as const, code: "invite_failed" };
      });
      if (!accepted.ok) inviteError = accepted.code;
    }

    if (user.verified && !user.welcome_email_sent_at) {
      try {
        await sendWelcomeEmail(user, locale);
        await updateEmailUser(user.id, { welcome_email_sent_at: new Date().toISOString() });
      } catch (error) {
        console.error("Leadta Google welcome email failed:", error instanceof Error ? error.message : "unknown error");
      }
    }

    // Corrida anónima de /explorar: solo en un registro nuevo sus leads pasan al usuario; el login de una cuenta existente no la reclama.
    // Nunca rompe el login; la cookie se borra al responder salvo que la corrida siga sin terminar (queda ligada a la cuenta y se completa al terminar).
    const exploreToken = request.cookies.get(EXPLORE_TOKEN_COOKIE)?.value;
    const clearExplore = exploreToken && isNewAccount ? await claimOnSignIn(exploreToken, user.id, toUserKind(user.kind)) : false;

    const auth = await pocketBaseFetch<PocketBaseAuth>(`/api/collections/users/impersonate/${encodeURIComponent(user.id)}`, {
      method: "POST",
      body: JSON.stringify({ duration: sessionDurationSeconds }),
    });
    if (!user.phone) {
      // No session until the phone is saved (POST /api/auth/phone); AuthForm shows the phone step.
      const response = NextResponse.redirect(new URL(`${locale === "en" ? "/en/login" : "/login"}?authStep=phone`, origin));
      setPendingPhoneCookie(response, auth.token);
      clearSessionCookie(response);
      clearOauthCookies(response);
      if (clearExplore) clearExploreCookie(response);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const isOwner = toUserRole(auth.record.role) === "owner";
    const prefix = locale === "en" ? "/en" : "";
    const destination = isOwner ? `${prefix}/owner` : `${prefix}/leadtita`;
    // Return path set by /api/auth/google (already validated there); re-checked to stay on this origin.
    const next = request.cookies.get(nextCookie)?.value ?? "";
    const back = next.startsWith("/") && !next.startsWith("//") ? new URL(next, origin) : null;
    const target = back && back.origin === origin ? back : new URL(destination, origin);
    if (inviteError) target.searchParams.set("inviteError", inviteError);
    const response = NextResponse.redirect(target);
    startSessionCookie(response, auth.token);
    clearOauthCookies(response);
    if (clearExplore) clearExploreCookie(response);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return errorRedirect(locale);
  }
}
