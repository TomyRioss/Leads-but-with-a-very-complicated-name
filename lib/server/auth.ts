import { NextResponse } from "next/server";
import { PocketBaseRequestError, pocketBaseFetch, pocketBasePublicFetch } from "@/lib/server/pocketbase";
import { hasActivePlan } from "@/lib/server/usage-limits";
import { trialAccess, trialEndsAt, type TrialAccess } from "@/lib/trial";

const sessionCookieName = "leadta_session";
const sessionDurationSeconds = 60 * 60 * 24 * 30;
const signedOutCookieName = "leadta_signed_out";
/** Un token de PocketBase no se revoca: la marca de logout cubre las respuestas en vuelo que vuelven a emitir la cookie tras cerrar sesión. */
const signedOutMaxAgeSeconds = 60 * 10;
const pendingPhoneCookieName = "leadta_google_phone";
const pendingPhoneMaxAgeSeconds = 60 * 15;

export type UserRole = "user" | "owner";
/** "member" = cuenta creada por invitación a un equipo: sin créditos ni trial propios, opera dentro de los negocios donde es miembro. Vacío = "owner". */
export type UserKind = "owner" | "member";
/** access: "expired" = trial over without a paid plan; trialEndsAt "" = no trial end (older account or owner). */
export type AppUser = { id: string; email: string; name: string; credits: number; role: UserRole; kind: UserKind; access: TrialAccess; trialEndsAt: string };
type PocketBaseAuthResponse = { token: string; record: PocketBaseUserRecord };

/** Only the exact string "owner" grants the owner role; anything else (missing field included) is a regular user. */
export function toUserRole(role: unknown): UserRole {
  return role === "owner" ? "owner" : "user";
}

/** Only the exact string "member" makes a member account; anything else (missing field included) is a regular account. */
export function toUserKind(kind: unknown): UserKind {
  return kind === "member" ? "member" : "owner";
}

function getCookie(request: Request, name: string) {
  const cookie = request.headers.get("cookie");
  if (!cookie) return "";
  const value = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!value) return "";
  try {
    return decodeURIComponent(value.slice(name.length + 1));
  } catch {
    return "";
  }
}

export function setSessionCookie(response: NextResponse, token: string) {
  let maxAge = sessionDurationSeconds;
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8")) as { exp?: unknown };
    if (typeof payload.exp === "number") {
      maxAge = Math.max(0, Math.min(sessionDurationSeconds, payload.exp - Math.floor(Date.now() / 1000)));
    }
  } catch {
    // Keep the default duration when the token payload isn't readable here.
  }
  response.cookies.set(sessionCookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

/** Inicio de sesión real (login, Google, teléfono, Modo Apoyo): setea la sesión y borra la marca de logout. Los refrescos usan setSessionCookie. */
export function startSessionCookie(response: NextResponse, token: string) {
  setSessionCookie(response, token);
  response.cookies.set(signedOutCookieName, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

/**
 * Logout: borra la sesión y deja una marca con el id del usuario. Un pedido autenticado que seguía en vuelo devuelve su
 * Set-Cookie refrescado después del logout y revive la sesión; con la marca, getCurrentUser ignora esa cookie (y /me la borra).
 */
export function signOutSession(request: Request, response: NextResponse) {
  clearSessionCookie(response);
  const userId = readAuthTokenClaims(getCookie(request, sessionCookieName))?.id;
  if (typeof userId === "string" && /^[A-Za-z0-9]{1,40}$/.test(userId)) {
    response.cookies.set(signedOutCookieName, userId, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: signedOutMaxAgeSeconds });
  }
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(sessionCookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/** Google sign-in without users.phone: the token waits here (no session yet) until the phone is saved. */
export function setPendingPhoneCookie(response: NextResponse, token: string) {
  response.cookies.set(pendingPhoneCookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: pendingPhoneMaxAgeSeconds,
  });
}

export function clearPendingPhoneCookie(response: NextResponse) {
  response.cookies.set(pendingPhoneCookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export function getPendingPhoneUser(request: Request) {
  return getCurrentUser(request, pendingPhoneCookieName);
}

export async function getCurrentUser(request: Request, cookieName = sessionCookieName) {
  const token = getCookie(request, cookieName);
  if (!token) return null;

  try {
    const claims = readAuthTokenClaims(token);
    if (cookieName === sessionCookieName && typeof claims?.id === "string" && claims.id === getCookie(request, signedOutCookieName)) return null;
    if (claims?.refreshable === false && typeof claims.id === "string") {
      const record = await pocketBasePublicFetch<PocketBaseUserRecord>(
        `/api/collections/users/records/${encodeURIComponent(claims.id)}`,
        { headers: { Authorization: token } },
      );
      return withTrialGate(request, { token, user: await mapUser(record) });
    }

    const auth = await pocketBasePublicFetch<PocketBaseAuthResponse>(
      "/api/collections/users/auth-refresh",
      { method: "POST", headers: { Authorization: token }, body: "{}" },
    );
    return withTrialGate(request, { token: auth.token, user: await mapUser(auth.record) });
  } catch (error) {
    if (error instanceof PocketBaseRequestError && [400, 401, 403].includes(error.status)) return null;
    throw error;
  }
}

type PocketBaseUserRecord = { id: string; email: string; name?: string; credits?: number; role?: unknown; kind?: unknown; created?: string };
type AuthTokenClaims = { id?: unknown; refreshable?: unknown };

function readAuthTokenClaims(token: string): AuthTokenClaims | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AuthTokenClaims;
  } catch {
    return null;
  }
}

// API paths an account with an expired trial still reaches: session, sign-in/out, paying, and limited connection revocation.
const TRIAL_OPEN_API = ["/api/auth/", "/api/subscriptions", "/api/mercadopago", "/api/teams/join"];

/** Expired trial: private APIs see no session (401); the open paths get the user with access "expired". */
function withTrialGate<T extends { user: AppUser }>(request: Request, session: T): T | null {
  if (session.user.access !== "expired") return session;
  const path = new URL(request.url).pathname;
  const customMcpMetadata = request.method === "GET" && path === "/api/integrations/custom-mcp";
  const customMcpRevoke = request.method === "DELETE" && /^\/api\/integrations\/custom-mcp\/[a-z0-9]{15}$/.test(path);
  return TRIAL_OPEN_API.some((prefix) => path.startsWith(prefix)) || customMcpMetadata || customMcpRevoke ? session : null;
}

/**
 * Acceso de una cuenta member: sigue al dueño del negocio activo (o del primero donde es miembro). Sin membresías o con el dueño
 * vencido = "expired"; si no, "ok" (nunca tiene trial propio). Solo corre para cuentas member: las normales no pagan consultas extra.
 */
async function memberAccess(userId: string): Promise<TrialAccess> {
  try {
    const [{ resolveBusinessScope }, { listMemberships }] = await Promise.all([import("@/lib/server/workspace/active"), import("@/lib/server/teams/access")]);
    const scope = await resolveBusinessScope(userId);
    let ownerId = scope.businessId && scope.userId !== userId ? scope.userId : "";
    if (!ownerId) ownerId = (await listMemberships(userId)).find((membership) => membership.role !== "owner")?.ownerUserId ?? "";
    if (!ownerId) return "expired";
    const owner = await pocketBaseFetch<{ role?: unknown; created?: string }>(`/api/collections/users/records/${encodeURIComponent(ownerId)}?fields=role,created`);
    const ownerEndsAt = toUserRole(owner.role) === "owner" ? "" : trialEndsAt(owner.created);
    const paid = ownerEndsAt && Date.now() >= Date.parse(ownerEndsAt) ? await hasActivePlan(ownerId) : false;
    return trialAccess(ownerEndsAt, paid) === "expired" ? "expired" : "ok";
  } catch (error) {
    // Falla cerrado: sin poder verificar al dueño (ni su plan) no se da acceso; el miembro reintenta cuando PocketBase responda.
    console.error("Leadta member access check failed:", error instanceof Error ? error.message : "unknown error");
    return "expired";
  }
}

async function mapUser(record: PocketBaseUserRecord): Promise<AppUser> {
  const role = toUserRole(record.role);
  const kind = toUserKind(record.kind);
  if (kind === "member" && role !== "owner") {
    return {
      id: record.id,
      email: record.email,
      name: record.name || "",
      credits: typeof record.credits === "number" && record.credits >= 0 ? record.credits : 0,
      role,
      kind,
      access: await memberAccess(record.id),
      trialEndsAt: "",
    };
  }
  const endsAt = role === "owner" ? "" : trialEndsAt(record.created);
  // Subscription lookup only once the trial is over: in-trial and older accounts cost no extra query.
  const paid = endsAt && Date.now() >= Date.parse(endsAt) ? await hasActivePlan(record.id) : false;
  return {
    id: record.id,
    email: record.email,
    name: record.name || "",
    credits: typeof record.credits === "number" && record.credits >= 0 ? record.credits : 0,
    role,
    kind,
    access: trialAccess(endsAt, paid),
    trialEndsAt: endsAt,
  };
}

export function withRefreshedSession(response: NextResponse, token: string) {
  setSessionCookie(response, token);
  return response;
}
