import type { MentionLeadOption } from "@/app/[locale]/lead-suite/lead-mention-popover";
import { markStale } from "@/lib/client/swr-cache";
import { fetchJson, type Query } from "@/lib/client/use-swr";

// Consultas cacheadas del panel Lead Suite de Leadtita (lib/client/use-swr.ts: stale-while-revalidate, aislado por usuario y negocio activo,
// persistido en sessionStorage). Clave = negocio + name + params: los params son solo lo que cambia la respuesta (sub-tab o búsqueda).

export type SidebarView = "saved" | "recent" | "contacted";
export const SIDEBAR_VIEWS: SidebarView[] = ["saved", "recent", "contacted"];
export type MessageModel = { id: string; name: string; text: string; isDefault: boolean; context?: string; scope?: string };

export type SidebarLeadsData = { items: MentionLeadOption[]; businessId?: string };
export type MessageModelsData = { items: MessageModel[] };

export const SIDEBAR_LEADS = "sidebar-leads";
export const SEARCH_LIMIT = 20;

export const sidebarViewQuery = (view: SidebarView): Query<SidebarLeadsData> => ({
  name: SIDEBAR_LEADS,
  params: `view|${view}`,
  fetcher: () => fetchJson<SidebarLeadsData>(`/api/lead-suite/leads?view=${view}`, { validate: (body) => Array.isArray(body.items) }),
});

export const sidebarSearchQuery = (term: string): Query<SidebarLeadsData> => ({
  name: SIDEBAR_LEADS,
  params: `search|${term.toLowerCase()}`,
  fetcher: () => fetchJson<SidebarLeadsData>(`/api/lead-suite/leads?mention=1&limit=${SEARCH_LIMIT}&q=${encodeURIComponent(term)}`, { validate: (body) => Array.isArray(body.items) }),
});

export const messageModelsQuery = (): Query<MessageModelsData> => ({
  name: "sidebar-models",
  params: "",
  fetcher: () => fetchJson<MessageModelsData>("/api/lead-suite/chat/message-models", { validate: (body) => Array.isArray(body.items) }),
});

/** Tras guardar/quitar la estrella: las demás listas del panel (sub-tabs y búsquedas) quedan viejas y se revalidan al mostrarse; `exceptParams` ya se actualizó a mano. */
export function invalidateSidebarLeads(exceptParams: string) {
  markStale((key) => {
    const [, name, ...rest] = key.split("|");
    return name === SIDEBAR_LEADS && rest.join("|") !== exceptParams;
  });
}
