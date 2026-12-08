import { defineRouting } from "next-intl/routing";

// Claves = carpetas internas de app/[locale]; el resto de las rutas no se traduce y pasa tal cual.
// Las URLs viejas /en/terminos y /en/privacidad redirigen solas a /en/terms y /en/privacy.
const pathnames: Record<string, string | { es: string; en: string }> = {
  "/terminos": { es: "/terminos", en: "/terms" },
  "/privacidad": { es: "/privacidad", en: "/privacy" },
};

export const routing = defineRouting({
  locales: ["es", "en"],
  defaultLocale: "es",
  localePrefix: "as-needed",
  // Sin prefijo siempre es español: sin detección por Accept-Language ni cookie NEXT_LOCALE; el inglés solo con /en explícito.
  localeDetection: false,
  pathnames,
});
