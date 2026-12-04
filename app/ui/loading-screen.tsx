"use client";

import { useTranslations } from "next-intl";

// Cliente: loading.tsx no puede leer datos de runtime (locale) en servidor; usa los mensajes del NextIntlClientProvider del layout.
// Pantalla de carga de rutas (loading.tsx): fondo oscuro fijo, wordmark Leadta y spinner fino lime.
// Los tokens se fijan en el wrapper para que no se inviertan con el modo oscuro del sitio.
// Aparece con retraso (200 ms) y fade corto (180 ms) para no parpadear en cargas instantáneas; keyframes en globals.css.
export function LoadingScreen() {
  const t = useTranslations("LoadingScreen");
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[60] flex animate-[loading-screen-in_180ms_ease-out_200ms_both] flex-col items-center justify-center gap-7 bg-(--ash-950) [--ash-100:#eaede8] [--ash-800:#303430] [--ash-950:#171918] [--lime:#c9e94f]"
    >
      <span
        aria-hidden="true"
        className="text-[40px] leading-none font-bold tracking-[-0.06em] text-(--ash-100) [font-style:oblique_4deg]"
      >
        Leadta<span className="text-(--lime)">.</span>
      </span>
      <span
        aria-hidden="true"
        className="block size-7 rounded-full border-2 border-(--ash-800) border-t-(--lime) motion-safe:animate-[spin_900ms_linear_infinite]"
      />
      <span className="sr-only">{t("label")}</span>
    </div>
  );
}
