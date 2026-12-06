"use client";

import { useTranslations } from "next-intl";
import type { CrmColumn, CrmStage } from "@/lib/crm";

export const TAB_FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)";
export const FIELD_CLASS = `min-h-10 w-full rounded-lg border border-(color:--line) bg-(--paper) px-3 text-sm text-(color:--ink) placeholder:text-(color:--ash-500) ${TAB_FOCUS}`;
export const GHOST_BUTTON = `inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-(color:--line) bg-(--paper) px-3 text-sm font-semibold text-(color:--ink) hover:bg-(--ash-50) disabled:cursor-not-allowed disabled:opacity-60 ${TAB_FOCUS}`;
export const ICON_BUTTON = `inline-grid size-10 place-items-center rounded-lg text-(color:--ash-700) hover:bg-(--ash-100) disabled:opacity-50 ${TAB_FOCUS}`;

const STAGE_STYLE: Record<CrmStage, string> = {
  not_contacted: "bg-(--ash-100) text-(color:--ash-700) border-(color:--ash-200)",
  contacted: "bg-(--ash-200) text-(color:--ink) border-(color:--ash-300)",
  replied: "bg-(--ash-150) text-(color:--ink) border-(color:--ash-300)",
  meeting: "bg-(--lime) text-(color:--ink) border-(color:--lime-dark)",
  won: "bg-(--lime-dark) text-(color:--ink) border-(color:--lime-dark)",
  lost: "bg-(--paper) text-(color:--ash-600) border-(color:--ash-300)",
};
/** Punto de color de cada etapa (encabezado de columna). */
export const STAGE_DOT: Record<CrmStage, string> = {
  not_contacted: "bg-(--ash-400)", contacted: "bg-(--ash-600)", replied: "bg-(--ash-500)", meeting: "bg-(--lime)", won: "bg-(--lime-dark)", lost: "bg-(--ash-300)",
};

/** `label` reemplaza al nombre de la etapa cuando el tablero tiene columnas propias. */
export function StageBadge({ stage, label }: { stage: CrmStage; label?: string }) {
  const t = useTranslations("Crm.stages");
  return <span data-stage={stage} className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${STAGE_STYLE[stage]}`}>{label ?? t(stage)}</span>;
}

/** Nombre de una columna de tablero: el que le puso el usuario o, si es una de las 4 por defecto sin renombrar, el traducido. */
export function useColumnLabel() {
  const t = useTranslations("Crm.columns");
  return (column: CrmColumn) => column.label || (column.status ? t(column.status) : "");
}

/** Punto de color de una columna: el de su etapa o, si es propia, neutro. */
export const columnDot = (column: CrmColumn) => (column.status ? STAGE_DOT[column.status] : "bg-(--ash-400)");

/** Inicial del contacto en un círculo lima (teléfono si no tiene nombre). */
export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const initial = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-(--lime) font-bold text-(color:--ink) ${size === "lg" ? "size-14 text-xl" : "size-9 text-sm"}`}>{initial}</span>;
}

const DAY_MS = 86_400_000;

/** "hace 3 días" / "ayer" con Intl; fechas de más de 30 días van en formato corto. */
export function formatRelative(iso: string | null, locale: string, fallback: string): string {
  if (!iso) return fallback;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return fallback;
  const diff = time - Date.now();
  const days = Math.round(diff / DAY_MS);
  if (Math.abs(days) > 30) return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(time);
  if (Math.abs(diff) < 3_600_000) return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.round(diff / 60_000), "minute");
  if (Math.abs(diff) < DAY_MS) return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.round(diff / 3_600_000), "hour");
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
}

export function formatDateTime(iso: string | null | undefined, locale: string, fallback: string): string {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(time) : fallback;
}
