// Ver conversaciones de Leadtita de un negocio: reglas puras (el selfcheck las corre con node plano).
// Una conversación guarda mensajes sueltos de un usuario (sin negocio); el negocio de cada turno sale de team_activity ("leadtita_message").

import type { TeamRole } from "./teams";

/** Turno terminado en un negocio: lo registra el servidor justo antes de responder al cliente. */
export type TurnRow = { business: string; at: number };

/** El cliente fecha la respuesta del asistente al recibirla: llega un poco después de que el servidor registra el turno. */
export const TURN_GRACE_MS = 5_000;
/** Mensajes visibles por lectura (los más recientes). */
export const MAX_VISIBLE_MESSAGES = 100;

/**
 * Quién puede leer la conversación de quién: nadie sin permiso de equipo (vendedor), cada uno la propia, el dueño todas y el admin
 * las de admins y vendedores (nunca las del dueño).
 */
export function canViewConversation(viewerRole: TeamRole | null | undefined, viewerId: string, targetRole: TeamRole, targetId: string): boolean {
  if (!viewerRole || viewerRole === "seller") return false;
  if (viewerId === targetId || viewerRole === "owner") return true;
  return targetRole !== "owner";
}

/**
 * ¿El mensaje (fecha en ms) pertenece a un turno de `businessId` posterior a `notBefore`? `rows` = turnos de esa conversación en todos los
 * negocios del autor, de más viejo a más nuevo. Cada turno cubre desde el anterior hasta su propio registro (más la gracia); lo que quedó
 * sin turno registrado (fallido o en curso) o sin fecha no se puede atribuir a un negocio y se descarta.
 */
export function belongsToBusiness(at: number | null, rows: readonly TurnRow[], businessId: string, notBefore: number): boolean {
  if (at === null || !Number.isFinite(at) || at < notBefore) return false;
  const turn = rows.find((row) => at <= row.at + TURN_GRACE_MS);
  return turn?.business === businessId;
}
