import { defineRouting } from "next-intl/routing";

// Solo español: el inglés está desactivado. proxy.ts redirige /en y /en/* a la ruta española equivalente.
export const routing = defineRouting({
  locales: ["es"],
  defaultLocale: "es",
  localePrefix: "as-needed",
  // Sin detección por Accept-Language ni cookie NEXT_LOCALE.
  localeDetection: false,
});
