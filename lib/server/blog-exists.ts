import { BLOG_LOCALES, BLOG_SLUG_MAX, BLOG_SLUG_PATTERN, type BlogLocale } from "@/lib/blog";
import { pocketBaseFetch } from "@/lib/server/pocketbase";

// Sin "use cache": corre en proxy.ts, antes de que la respuesta empiece a streamear (ahí aún se puede responder 404).
const TTL_MS = 60_000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { exists: boolean; expires: number }>();

/**
 * Indica si hay un artículo publicado para locale + slug.
 * Slug inválido o locale desconocido: false sin consultar PocketBase. Error de PocketBase: lanza (no se cachea).
 * Caché en memoria por instancia (60 s) para no sumar una consulta por cada visita.
 */
export async function blogPostExists(locale: string, slug: string): Promise<boolean> {
  if (!BLOG_LOCALES.includes(locale as BlogLocale) || slug.length > BLOG_SLUG_MAX || !BLOG_SLUG_PATTERN.test(slug)) return false;
  const key = `${locale}:${slug}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.exists;
  const params = new URLSearchParams({
    filter: `status = "published" && locale = ${JSON.stringify(locale)} && slug = ${JSON.stringify(slug)}`,
    fields: "id",
    perPage: "1",
    skipTotal: "1",
  });
  const result = await pocketBaseFetch<{ items: unknown[] }>(`/api/collections/blog_posts/records?${params.toString()}`);
  const exists = result.items.length > 0;
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { exists, expires: Date.now() + TTL_MS });
  return exists;
}
