// Modo Apoyo (el owner opera dentro de la cuenta de un usuario). Reglas puras y constantes compartidas por servidor y cliente.

/** Duración máxima de una sesión de apoyo: es también la vida del token que emite PocketBase. */
export const SUPPORT_MODE_SECONDS = 60 * 60;
/** Cookie httpOnly con la sesión original del owner; su presencia activa los bloqueos del servidor. */
export const SUPPORT_OWNER_COOKIE = "leadta_support_owner";
/** Cookie legible por el navegador (solo cosmética): evita pedir /api/auth/me en páginas sin Modo Apoyo. */
export const SUPPORT_FLAG_COOKIE = "leadta_support_flag";

export type SupportTarget = { id: string; role?: string };
export type SupportTargetCheck = "ok" | "self" | "owner";

/** El owner solo puede entrar a cuentas de otros usuarios comunes: ni a la propia ni a otra cuenta owner. */
export function checkSupportTarget(ownerId: string, target: SupportTarget): SupportTargetCheck {
  if (target.id === ownerId) return "self";
  if (target.role === "owner") return "owner";
  return "ok";
}

/** `exp` (segundos epoch) del payload de un JWT de PocketBase, o null si no se puede leer. */
export function tokenExpiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "="));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

/** Segundos que le quedan a la sesión de apoyo, acotados a SUPPORT_MODE_SECONDS; 0 si venció o no hay expiración legible. */
export function supportSecondsLeft(exp: number | null, nowMs: number): number {
  if (exp === null) return 0;
  return Math.max(0, Math.min(SUPPORT_MODE_SECONDS, Math.floor(exp - nowMs / 1000)));
}

/** Minutos enteros (hacia arriba) para mostrar en el banner. */
export function supportMinutesLeft(secondsLeft: number): number {
  return Math.max(0, Math.ceil(secondsLeft / 60));
}

/** Verdadero si el header Cookie trae la cookie `name` con valor no vacío. */
export function hasCookie(cookieHeader: string | null | undefined, name: string): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(";").some((part) => {
    const trimmed = part.trim();
    return trimmed.startsWith(`${name}=`) && trimmed.length > name.length + 1;
  });
}
