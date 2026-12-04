import { fetchJson, type Query } from "@/lib/client/use-swr";
import type { ContactedLead, LeadContact, LeadContactStatus, LeadMatch, LeadSuiteMetrics } from "@/lib/lead-suite";
import type { DailyAnalysis, InsightMetrics } from "@/lib/server/lead-suite-insights";
import type { WeeklyView } from "@/lib/server/lead-suite-weekly-view";

// Consultas cacheadas de Lead Suite (lib/client/use-swr.ts). Clave = negocio + name + params: los parámetros son solo lo que cambia
// la respuesta (rango, página, filtro); las fechas `from`/`to` se calculan al pedir, nunca forman parte de la clave.
// Compartidas por las pestañas y por la precarga de pestañas vecinas.

const DAY_MS = 86_400_000;

export type DashboardData = { businessId?: string; metrics: LeadSuiteMetrics; /** Ausente en respuestas viejas o simuladas. */ contactedLeads?: ContactedLead[]; recentContacts: LeadContact[] };
export type InsightsData = { businessId?: string; metrics: InsightMetrics; analysis: DailyAnalysis; refreshesLeft: number };
// registeredIn: nombre del otro negocio de la cuenta donde el lead ya estaba registrado (se agregó a este sin cobrar).
export type LeadRow = LeadMatch & { registeredIn?: string };
export type LeadsPage = { items: LeadRow[]; page: number; totalPages: number; businessId?: string };
export type WeeklyData = WeeklyView;
export type LeadsFilter = { status: "" | LeadContactStatus; search: string; archived: boolean; page: number };

export type RangeDays = 7 | 30 | 90;

const range = (days: number) => {
  const to = new Date();
  return { from: new Date(to.getTime() - days * DAY_MS).toISOString(), to: to.toISOString() };
};

export const dashboardQuery = (days: RangeDays, fallback: string): Query<DashboardData> => ({
  name: "dashboard",
  params: String(days),
  fetcher: () => {
    const { from, to } = range(days);
    return fetchJson<DashboardData>(`/api/lead-suite/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { validate: (body) => Boolean(body.metrics), fallback });
  },
});

export function insightsUrl(days: number, locale: string, refresh = false) {
  const { from, to } = range(days);
  const params = new URLSearchParams({ from, to, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", locale });
  if (refresh) params.set("refresh", "1");
  return `/api/lead-suite/insights?${params}`;
}

export const insightsQuery = (days: RangeDays, locale: string, fallback: string): Query<InsightsData> => ({
  name: "insights",
  params: `${days}|${locale}|${Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"}`,
  fetcher: () => fetchJson<InsightsData>(insightsUrl(days, locale), { validate: (body) => Boolean(body.metrics), fallback }),
});

export const reportQuery = (fallback: string): Query<WeeklyData> => ({
  name: "report",
  params: "",
  fetcher: () => fetchJson<WeeklyData>("/api/lead-suite/report", { validate: (body) => Boolean(body.prediction), fallback }),
});

export const leadsQuery = ({ status, search, archived, page }: LeadsFilter): Query<LeadsPage> => ({
  name: "leads",
  params: `${archived ? "archived" : "all"}|${status}|${search}|${page}`,
  fetcher: () => {
    const params = new URLSearchParams({ page: String(page) });
    if (status) params.set("status", status);
    if (search) params.set("q", search);
    if (archived) params.set("archived", "1");
    return fetchJson<LeadsPage>(`/api/lead-suite/leads?${params}`, { validate: (body) => Array.isArray(body.items) });
  },
});
