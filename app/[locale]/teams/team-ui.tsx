"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BadgeDollarSign, Crown, ShieldCheck } from "lucide-react";
import { FOCUS } from "@/app/workspace/workspace-ui";
import type { TeamRole } from "./teams-types";

export const FIELD = `min-h-11 w-full rounded-lg border border-(color:--line) bg-(--paper) px-3 text-sm text-(color:--ink) placeholder:text-(color:--ash-500) disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const FIELD_LABEL = "text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase";

const ROLE_ICON = { owner: Crown, admin: ShieldCheck, seller: BadgeDollarSign } as const;

/** Chip del rol: mismo ícono que el selector de negocios (ventas para vendedor, escudo para admin). */
export function RoleChip({ role }: { role: TeamRole }) {
  const t = useTranslations("Teams.roles");
  const Icon = ROLE_ICON[role];
  const tone = role === "owner" ? "bg-(--lime) text-(color:--ink)" : "bg-(--ash-100) text-(color:--ash-800)";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
      <Icon size={13} strokeWidth={2} aria-hidden="true" />{t(role)}
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  return <span className="grid size-10 shrink-0 place-items-center rounded-full bg-(--ash-950) text-sm font-semibold text-(--lime)" aria-hidden="true">{(name.trim().charAt(0) || "?").toUpperCase()}</span>;
}

const ERROR_CODES = new Set(["network", "unauthorized", "forbidden", "not_found", "invalid_token", "expired", "member_cap_exceeded", "invalid_input", "email_mismatch", "invite_limit", "removed", "team_full", "email_failed", "no_active_business", "rate_limited"]);

/** Código del contrato ({error}) → texto traducido. */
export function useTeamError() {
  const t = useTranslations("Teams.errors");
  return useCallback((error: string, status = 0) => {
    if (ERROR_CODES.has(error)) return t(error);
    if (status === 401) return t("unauthorized");
    if (status === 403) return t("forbidden");
    if (status === 404) return t("not_found");
    return t("generic");
  }, [t]);
}

/** Fecha corta según el idioma de la página. */
export function useFormatters() {
  const locale = useLocale();
  const tag = locale === "es" ? "es-AR" : "en-US";
  return {
    number: (value: number) => value.toLocaleString(tag),
    date: (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(tag, { day: "numeric", month: "short", year: "numeric" }); },
    dateTime: (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(tag, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); },
  };
}
