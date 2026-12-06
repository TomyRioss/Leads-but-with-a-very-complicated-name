import { NextResponse, type NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";
import { blogPostExists } from "./lib/server/blog-exists";

const intl = createMiddleware(routing);

// /blog/<slug> o /en/blog/<slug> (es es el locale por defecto y va sin prefijo).
const BLOG_POST_PATH = /^(?:\/(en))?\/blog\/([^/]+)\/?$/;

// URLs legales viejas en inglés (/en/terminos, /en/privacidad): next-intl ya redirige a /en/terms y /en/privacy con 307; acá se vuelve permanente (308) para SEO.
const LEGACY_LEGAL_PATH = /^\/en\/(?:terminos|privacidad)\/?$/;

/**
 * El loading.tsx de [locale] envuelve cada página en Suspense: cuando la página llega a notFound() la respuesta ya
 * empezó a streamear con 200 (soft 404). El status solo se puede fijar antes del primer byte, así que un slug
 * inexistente se rechaza acá y se reescribe a una ruta sin match (404 real con la pantalla de not-found).
 */
export default async function proxy(request: NextRequest) {
  const response = intl(request);
  const location = response.headers.get("location");
  if (location) return LEGACY_LEGAL_PATH.test(request.nextUrl.pathname) ? NextResponse.redirect(location, 308) : response;
  const match = BLOG_POST_PATH.exec(request.nextUrl.pathname);
  if (!match) return response;
  const locale = match[1] ?? routing.defaultLocale;
  let slug = match[2];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Percent-encoding inválido: no cumple el patrón de slug y cae en 404 abajo.
  }
  try {
    if (await blogPostExists(locale, slug)) return response;
  } catch {
    // PocketBase caído: que decida la página (no convertir un artículo real en 404 por una falla transitoria).
    return response;
  }
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}/_blog-not-found`;
  return NextResponse.rewrite(url);
}

export const config = {
  // 149e9513-…: Vercel BotID's proxy path; the locale rewrite would break it.
  matcher: "/((?!api|trpc|_next|_vercel|149e9513-01fa-4fb0-aad4-566afd725d1b|(?:[^/]+/)?(?:opengraph|twitter)-image|.*\\..*).*)",
};
