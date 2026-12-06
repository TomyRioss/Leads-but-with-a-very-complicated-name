import { NextResponse } from "next/server";
import { clearSessionCookie, getCurrentUser, setSessionCookie, startSessionCookie } from "@/lib/server/auth";
import { errorTranslator } from "@/lib/server/locale";
import { SUPPORT_FLAG_COOKIE, SUPPORT_OWNER_COOKIE, hasCookie, supportSecondsLeft, tokenExpiry } from "@/lib/support-mode";

// Modo Apoyo: la sesión del usuario objetivo es un token de impersonación de PocketBase (no refrescable, vida acotada)
// en la cookie de sesión normal; la sesión original del owner queda en una cookie httpOnly aparte hasta salir.

const cookieBase = { secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };

/** Verdadero si el request trae la cookie de Modo Apoyo. Solo por presencia: sirve para bloquear, nunca para dar permisos. */
export function supportModeActive(request: Request) {
  return hasCookie(request.headers.get("cookie"), SUPPORT_OWNER_COOKIE);
}

/** 403 si el request está en Modo Apoyo (pagos, suscripción, contraseña, cambio de sesión); null si puede seguir. */
export function supportBlocked(request: Request): NextResponse | null {
  if (!supportModeActive(request)) return null;
  return NextResponse.json({ error: errorTranslator(request)("supportBlocked"), code: "support_mode_blocked" }, { status: 403 });
}

/** Sesión original del owner guardada al entrar; null si no hay cookie, venció o ya no es owner. Lanza si PocketBase no responde. */
export async function readSupportOwner(request: Request) {
  if (!supportModeActive(request)) return null;
  const session = await getCurrentUser(request, SUPPORT_OWNER_COOKIE);
  return session && session.user.role === "owner" ? session : null;
}

/** Deja la sesión del usuario objetivo y guarda la del owner. maxAge = lo que le queda al token de impersonación. */
export function enterSupportCookies(response: NextResponse, targetToken: string, ownerToken: string) {
  const seconds = supportSecondsLeft(tokenExpiry(targetToken), Date.now());
  startSessionCookie(response, targetToken);
  response.cookies.set(SUPPORT_OWNER_COOKIE, ownerToken, { ...cookieBase, httpOnly: true, maxAge: seconds });
  response.cookies.set(SUPPORT_FLAG_COOKIE, "1", { ...cookieBase, httpOnly: false, maxAge: seconds });
  return seconds;
}

/** Devuelve la sesión al owner y borra las cookies de Modo Apoyo. */
export function leaveSupportCookies(response: NextResponse, ownerToken: string) {
  setSessionCookie(response, ownerToken);
  clearSupportOnly(response);
}

/** Borra las cookies de Modo Apoyo sin tocar la de sesión. */
export function clearSupportOnly(response: NextResponse) {
  response.cookies.set(SUPPORT_OWNER_COOKIE, "", { ...cookieBase, httpOnly: true, maxAge: 0 });
  response.cookies.set(SUPPORT_FLAG_COOKIE, "", { ...cookieBase, httpOnly: false, maxAge: 0 });
}

/** Borra todo (sesión incluida): la sesión de apoyo no se puede restaurar. */
export function clearSupportAndSession(response: NextResponse) {
  clearSessionCookie(response);
  clearSupportOnly(response);
}

/** Línea de log del servidor: sin tokens ni contraseñas, solo ids y emails. */
export function logSupport(event: "start" | "end" | "expired", owner: { id: string; email: string }, target: { id: string; email: string }) {
  console.info(`Leadta support mode ${event}: owner=${owner.email} (${owner.id}) target=${target.email} (${target.id})`);
}
