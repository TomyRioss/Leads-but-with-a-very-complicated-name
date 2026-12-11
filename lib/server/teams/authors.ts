import "server-only";
import type { FeedAuthor } from "@/lib/workspace/types";
import { pocketBaseFetch } from "@/lib/server/pocketbase";
import { isId } from "@/lib/server/teams/access";

/** Quién puede ver el autor de cada ítem y alternar Todos / Personal: dueño y admin. El vendedor solo ve lo suyo. */
export const canSeeAllAuthors = (role: string | null | undefined) => role === "owner" || role === "admin";

/**
 * Nombres de los autores en UNA consulta (sin N+1). `fallbackId` = autor de los registros sin autor guardado (el dueño del negocio).
 * Devuelve id → { name, mine }; un id desconocido queda con nombre vacío (la UI no muestra nada).
 */
export async function resolveAuthors(ids: Iterable<string>, viewerId: string): Promise<Map<string, FeedAuthor>> {
  const unique = [...new Set([...ids].filter(isId))].slice(0, 50);
  const out = new Map<string, FeedAuthor>();
  if (!unique.length) return out;
  const filter = unique.map((id) => `id = ${JSON.stringify(id)}`).join(" || ");
  const list = await pocketBaseFetch<{ items: { id: string; name?: string; email?: string }[] }>(
    `/api/collections/users/records?${new URLSearchParams({ filter, perPage: String(unique.length), skipTotal: "1", fields: "id,name,email" })}`,
  ).catch(() => ({ items: [] }));
  for (const row of list.items) out.set(row.id, { name: (row.name || row.email?.split("@")[0] || "").trim(), mine: row.id === viewerId });
  return out;
}
