// Tope mensual de mensajes por cuenta (dueño del negocio). Lo define el plan de cada cuenta en la app (lib/plans.ts, lib/membership.ts)
// y llega al worker en cada llamada de sesión (`?limit=<n>`): el worker no tiene ningún tope fijo. Sin tope conocido NO se envía (falla seguro).
export const LIMIT_MAX = 1_000_000;

/** Query `limit` -> `{ ok, value }`. Ausente = `{ ok: true, value: null }`; cualquier otra cosa que no sea un entero 0..LIMIT_MAX = `{ ok: false }`. */
export function parseMonthlyLimit(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string' || !/^\d{1,7}$/.test(raw)) return { ok: false, value: null };
  const value = Number(raw);
  return value <= LIMIT_MAX ? { ok: true, value } : { ok: false, value: null };
}

/** Envios que quedan en el mes. 0 si el tope no se conoce: nunca se envia a ciegas. */
export const monthlyRoom = (limit, sent) => (Number.isInteger(limit) && limit >= 0 ? Math.max(0, limit - (Number.isFinite(sent) ? sent : 0)) : 0);
