"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, ArrowLeft, Check, ChevronRight, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { FOCUS, LABEL, PageHeader, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { MCP_MARKETPLACE, MCP_MARKETPLACE_CATEGORIES, filterMcpMarketplace, type McpMarketplaceCategory } from "@/lib/mcp-marketplace";
import { McpLogo } from "./mcp-logo";
import { toolConnection, toolState, useMcpConnections, type McpToolState } from "./use-mcp-connections";

/** /conectores/marketplace: catálogo con búsqueda y filtro por categoría. Cada tarjeta lleva al detalle, donde se conecta. */
export function MarketplaceView() {
  const t = useTranslations("McpMarketplace");
  const { load, connections, refresh } = useMcpConnections();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<McpMarketplaceCategory | "all">("all");
  const descriptions = useMemo(() => Object.fromEntries(MCP_MARKETPLACE.map((item) => [item.id, t(`items.${item.id}.description`)])), [t]);
  const visible = useMemo(() => filterMcpMarketplace(MCP_MARKETPLACE, query, category, descriptions), [query, category, descriptions]);

  // Estado agregado por herramienta: conectada en cualquier alcance; con error si alguna conexión necesita reconectar.
  const states = useMemo(() => {
    const map = new Map<string, McpToolState>();
    for (const item of MCP_MARKETPLACE) {
      const found = (["account", "business"] as const).map((scope) => toolState(toolConnection(connections, item.id, scope)));
      map.set(item.id, found.includes("error") ? "error" : found.includes("connected") ? "connected" : "idle");
    }
    return map;
  }, [connections]);

  return (
    <>
      <Link href="/conectores" className={`mb-4 inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-(color:--ash-700) hover:text-(color:--ink) ${FOCUS}`}><ArrowLeft size={15} aria-hidden="true" />{t("back")}</Link>
      <PageHeader id="marketplace-title" title={t("title")} intro={t("intro")} />

      {load === "error" && <p role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">
        <AlertTriangle size={16} aria-hidden="true" />{t("loadError")}
        <button type="button" onClick={() => void refresh()} className={`inline-flex items-center gap-1 rounded-md font-semibold underline underline-offset-2 ${FOCUS}`}><RefreshCw size={14} aria-hidden="true" />{t("retry")}</button>
      </p>}

      <div className="mb-5 grid gap-3">
        <label className="relative block max-w-xl">
          <span className="sr-only">{t("searchLabel")}</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(color:--muted)" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} autoComplete="off"
            className={`min-h-11 w-full rounded-lg border border-(color:--line) bg-(--paper) pr-3 pl-9 text-sm text-(color:--ink) placeholder:text-(color:--muted) ${FOCUS}`} />
        </label>
        <div role="group" aria-label={t("categoriesLabel")} className="flex flex-wrap gap-2">
          {(["all", ...MCP_MARKETPLACE_CATEGORIES] as const).map((id) => {
            const active = category === id;
            return (
              <button key={id} type="button" aria-pressed={active} onClick={() => setCategory(id)}
                className={`min-h-9 rounded-full border px-3.5 text-xs font-semibold ${FOCUS} ${active ? "border-(color:--lime) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"}`}>
                {id === "all" ? t("all") : t(`categories.${id}`)}
              </button>
            );
          })}
        </div>
        <p className="m-0 text-xs font-semibold text-(color:--muted)" role="status" aria-live="polite" data-testid="mcp-count">{t("count", { count: visible.length })}</p>
      </div>

      {visible.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-(color:--line) px-4 py-10 text-center" data-testid="mcp-empty">
          <p className="m-0 font-semibold text-(color:--ink)">{t("emptyTitle")}</p>
          <p className="m-0 text-sm text-(color:--muted)">{t("emptyText")}</p>
          <button type="button" onClick={() => { setQuery(""); setCategory("all"); }} className={`${SECONDARY_BUTTON} min-h-10`}>{t("clearFilters")}</button>
        </div>
      ) : (
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3" aria-busy={load === "loading"}>
          {visible.map((item) => {
            const state = states.get(item.id) ?? "idle";
            return (
              <li key={item.id} data-testid={`mcp-card-${item.id}`} data-state={state}>
                <Link href={`/conectores/marketplace/${item.id}`} aria-label={t("viewDetail", { name: item.name })}
                  className={`group flex h-full flex-col gap-3 rounded-xl border bg-(--paper) p-4 transition-colors hover:bg-(--ash-50) ${FOCUS} ${state === "connected" ? "border-(color:--lime-dark) shadow-[0_0_0_1px_var(--lime)]" : state === "error" ? "border-[#f1c7c2]" : "border-(color:--line)"}`}>
                  <div className="flex items-start gap-3">
                    <McpLogo item={item} />
                    <div className="min-w-0 flex-1">
                      <h2 className="m-0 truncate text-[15px] font-bold text-(color:--ink)">{item.name}</h2>
                      <p className={`${LABEL} m-0 mt-0.5`}>{t(`categories.${item.category}`)}</p>
                    </div>
                    {load === "loading" ? <LoaderCircle size={14} className="mt-1 animate-spin text-(color:--muted) motion-reduce:animate-none" aria-hidden="true" /> : null}
                    {state === "connected" && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-(--lime) px-2.5 py-1 text-[11px] font-bold text-(color:--ink)"><Check size={12} strokeWidth={3} aria-hidden="true" />{t("statusConnected")}</span>}
                    {state === "error" && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fff6f5] px-2.5 py-1 text-[11px] font-bold text-[#8a1c12] ring-1 ring-[#f1c7c2]"><AlertTriangle size={12} aria-hidden="true" />{t("statusError")}</span>}
                  </div>
                  <p className="m-0 flex-1 text-sm leading-relaxed text-(color:--ash-700)">{descriptions[item.id]}</p>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-(color:--ink)">{t("viewDetail", { name: item.name })}<ChevronRight size={14} aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" /></span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
