import type { MetadataRoute } from "next";
import { getPathname } from "@/i18n/navigation";
import { listAllPublishedSlugs } from "@/lib/server/blog";

const origin = new URL(process.env.APP_URL?.trim() || "https://leadta.app").origin;
// Solo español (sin prefijo): el inglés está desactivado y /en redirige.
const url = (path: string) => `${origin}${getPathname({ href: path, locale: "es" })}`;
// Fecha fija (no new Date() por request): subirla cuando cambie el contenido de las páginas fijas.
const STATIC_LAST_MODIFIED = new Date("2026-11-27");

function localized(path: string, priority: number): MetadataRoute.Sitemap {
  return [{ url: url(path), lastModified: STATIC_LAST_MODIFIED, changeFrequency: "weekly", priority }];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = [localized("/", 1), localized("/pricing", 0.8), localized("/blog", 0.7), localized("/terminos", 0.3), localized("/privacidad", 0.3)].flat();
  let posts: MetadataRoute.Sitemap = [];
  try {
    const all = await listAllPublishedSlugs();
    posts = all.filter((post) => post.locale === "es").map((post) => ({
      url: url(`/blog/${encodeURIComponent(post.slug)}`),
      lastModified: post.updated,
      changeFrequency: "monthly",
      priority: 0.6,
    }));
  } catch (error) {
    // ponytail: sin el blog el sitemap igual publica las páginas fijas.
    console.error("[sitemap] blog unavailable", error instanceof Error ? error.message : error);
  }
  return [...pages, ...posts];
}
