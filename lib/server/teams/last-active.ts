import "server-only";
import { PocketBaseRequestError, pocketBaseFetch } from "@/lib/server/pocketbase";
import type { TeamMember } from "@/lib/server/teams/service";

// Última actividad por miembro: una sola consulta agregada de team_activity (más recientes primero) que se corta
// apenas aparece cada miembro; nunca una consulta por miembro. Ventana y páginas acotadas.

const PAGE = 500;
const MAX_PAGES = 6; // 3.000 eventos
const WINDOW_DAYS = 90;
const quote = (value: string) => JSON.stringify(value);
const pbDate = (iso: string) => iso.replace("T", " ");

/** userId -> ISO de su evento más reciente dentro de la ventana; los que no figuran no tuvieron actividad. */
export async function lastActiveByUser(businessId: string, userIds: string[], now: Date = new Date()): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const wanted = new Set(userIds);
  if (!wanted.size) return found;
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const filter = `business = ${quote(businessId)} && created >= ${quote(pbDate(since))}`;
  try {
    for (let page = 1; page <= MAX_PAGES && found.size < wanted.size; page += 1) {
      const params = new URLSearchParams({ filter, sort: "-created", perPage: String(PAGE), page: String(page), skipTotal: "1", fields: "actor,created" });
      const list = await pocketBaseFetch<{ items: { actor?: string; created?: string }[] }>(`/api/collections/team_activity/records?${params}`);
      for (const row of list.items) {
        if (row.actor && row.created && wanted.has(row.actor) && !found.has(row.actor)) found.set(row.actor, row.created.replace(" ", "T"));
      }
      if (list.items.length < PAGE) break;
    }
  } catch (error) {
    // Colección ausente (migración sin aplicar): nadie con actividad.
    if (!(error instanceof PocketBaseRequestError && error.status === 404)) throw error;
  }
  return found;
}

/** Agrega lastActiveAt (ISO) a cada miembro con actividad; los demás quedan sin el campo. */
export async function withLastActive(businessId: string, members: TeamMember[]): Promise<(TeamMember & { lastActiveAt?: string })[]> {
  const last = await lastActiveByUser(businessId, members.map((member) => member.userId));
  return members.map((member) => (last.has(member.userId) ? { ...member, lastActiveAt: last.get(member.userId) } : member));
}
