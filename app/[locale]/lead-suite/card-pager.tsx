"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";

// Ítems por página: cada tarjeta con una página llena no pasa de ~730px a 1440 de ancho (sin scroll interno).
export const PENDING_PAGE_SIZE = 9;
/** Lista "Contactados": filas de dos líneas, como los seguimientos pendientes. */
export const CONTACTED_PAGE_SIZE = 9;
/** Las filas de respuesta son más altas (acciones de 32px) y la tarjeta suma la barra "Seleccionar todos". */
export const REPLIES_PAGE_SIZE = 7;

/** Página actual de una lista; si la lista se achica (refresco, borrado), la página se ajusta sola. */
export function usePagedItems<T>(items: readonly T[], size: number) {
  const [requested, setPage] = useState(1);
  const total = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(requested, total);
  return { page, total, setPage, pageItems: items.slice((page - 1) * size, page * size) };
}

export function CardPager({ section, page, total, onPage }: { section: string; page: number; total: number; onPage: (page: number) => void }) {
  const t = useTranslations("leadSuite");
  if (total <= 1) return null;
  const button = "auth-secondary-button ls-button inline-flex items-center gap-1 disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <nav aria-label={t("pagerLabel", { section })} className="mt-auto flex items-center justify-between gap-2 border-t border-(--line) pt-3">
      <button type="button" className={button} onClick={() => onPage(page - 1)} disabled={page <= 1}>
        <ChevronLeft size={14} aria-hidden />{t("pagerPrev")}
      </button>
      <span aria-live="polite" className="text-xs tabular-nums text-(color:--muted)">{t("pagerStatus", { page, total })}</span>
      <button type="button" className={button} onClick={() => onPage(page + 1)} disabled={page >= total}>
        {t("pagerNext")}<ChevronRight size={14} aria-hidden />
      </button>
    </nav>
  );
}
