"use client";

import type { ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2, Search } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import type { LeadtitaMessageStatus, ProposalFeedItem, ProposalStatus } from "@/lib/workspace/types";

const PROPOSAL_STYLE: Record<ProposalStatus, string> = {
  draft: "bg-(--ash-150) text-(color:--ash-800)",
  sent: "bg-(--lime) text-(color:--ink)",
  failed: "bg-[#fde3e0] text-[#8a1c12]",
};

const SCHEDULED_STYLE: Record<LeadtitaMessageStatus, string> = {
  scheduled: "bg-(--ash-150) text-(color:--ash-800)",
  queued: "bg-(--ash-150) text-(color:--ash-800)",
  sending: "bg-(--ash-200) text-(color:--ash-900)",
  sent: "bg-(--lime) text-(color:--ink)",
  delivered: "bg-(--lime) text-(color:--ink)",
  failed: "bg-[#fde3e0] text-[#8a1c12]",
  cancelled: "bg-(--ash-200) text-(color:--ash-700)",
};

/** Chip de estado: propuestas (editables) usan status.*; mensajes programados de Leadtita, un solo chip "Leadtita · <estado>". */
export function StatusChip({ kind, status }: { kind: ProposalFeedItem["kind"]; status: ProposalFeedItem["status"] }) {
  const t = useTranslations("Workspace.proposals");
  const scheduled = kind === "scheduled";
  const style = scheduled ? SCHEDULED_STYLE[status as LeadtitaMessageStatus] : PROPOSAL_STYLE[status as ProposalStatus];
  const label = scheduled
    ? t("scheduledChip", { status: t(`leadtitaStatus.${status as LeadtitaMessageStatus}`) })
    : t(`status.${status as ProposalStatus}`);
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${style ?? PROPOSAL_STYLE.draft}`}>{label}</span>;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "?";
}

type Props = {
  items: ProposalFeedItem[] | null; // null = cargando; ya filtrados por la búsqueda del servidor
  total: number; // total real (con filtros y búsqueda), no solo lo cargado
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  activeKey: string;
  unsaved: (item: ProposalFeedItem) => boolean;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (item: ProposalFeedItem) => void;
  filterChip?: ReactNode;
  className?: string;
};

export function ProposalsSubsidebar({ items, total, hasMore, loadingMore, onLoadMore, activeKey, unsaved, query, onQuery, onSelect, filterChip, className = "" }: Props) {
  const t = useTranslations("Workspace.proposals");
  const format = useFormatter();

  function shortDate(value: string) {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? format.dateTime(date, { day: "numeric", month: "short" }) : "";
  }

  return (
    <aside
      aria-label={t("subsidebarAria")}
      className={`flex w-full flex-col bg-(--paper) text-(color:--ink) max-[900px]:border-b max-[900px]:border-(color:--line) min-[901px]:sticky min-[901px]:top-[var(--campaign-banner-h,0px)] min-[901px]:h-[calc(100dvh-var(--campaign-banner-h,0px))] min-[901px]:w-80 min-[901px]:shrink-0 min-[901px]:overflow-y-auto min-[901px]:border-r min-[901px]:border-(color:--line) ${className}`}
    >
      <header className="px-4 pt-6 pb-4 sm:px-6 min-[901px]:px-5 min-[901px]:pt-8">
        <h1 id="proposals-title" className="text-2xl font-bold tracking-tight">{t("title")}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {items ? <span className="rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1 text-xs font-semibold text-(color:--ash-700)">{t("count", { count: total })}</span> : null}
          {filterChip}
        </div>
        {items && (items.length || query) ? (
          <div className="relative mt-4">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(color:--muted)" />
            <input
              type="search"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              aria-label={t("searchAria")}
              placeholder={t("searchPlaceholder")}
              className="min-h-10 w-full rounded-lg border border-(color:--line) bg-(--ash-50) py-2 pr-3 pl-9 text-sm placeholder:text-(color:--muted) focus-visible:border-(color:--ash-500) focus-visible:outline-2 focus-visible:outline-(color:--ink)"
            />
          </div>
        ) : null}
      </header>

      {items && (items.length || query) ? (
        items.length ? (
          <>
          <ul aria-label={t("listAria")} className="border-t border-(color:--line)">
            {items.map((item) => {
              const current = item.key === activeKey;
              const date = shortDate(item.date);
              return (
                <li key={item.key} className="border-b border-(color:--ash-150)">
                  <button
                    type="button"
                    data-key={item.key}
                    aria-current={current ? "true" : undefined}
                    onClick={() => onSelect(item)}
                    className={`flex w-full items-start gap-3 px-4 py-3 text-left -outline-offset-2 focus-visible:outline-2 focus-visible:outline-(color:--ink) sm:px-6 min-[901px]:px-5 ${current ? "min-[901px]:bg-(--ash-100)" : ""} hover:bg-(--ash-50)`}
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-(--ash-150) text-xs font-semibold text-(color:--ash-800)" aria-hidden="true">{initials(item.leadName || item.to)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.leadName || item.to}</span>
                        {date ? <span className="shrink-0 text-[11px] text-(color:--muted)">{date}</span> : null}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-(color:--muted)">
                        <span className="sr-only">{t(`channel.${item.channel}`)}:</span>{item.to}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <StatusChip kind={item.kind} status={item.status} />
                        {item.kind === "proposal" ? <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${item.source === "leadtita" ? "border-(color:--lime-dark) text-(color:--ash-800)" : "border-(color:--line) text-(color:--muted)"}`}>{t(`source.${item.source}`)}</span> : null}
                        {unsaved(item) ? <span className="text-[11px] text-(color:--muted)">{t("unsaved")}</span> : null}
                      </span>
                    </span>
                    {item.channel === "whatsapp"
                      ? <SiWhatsapp size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#25D366]" />
                      : <SiGmail size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#EA4335]" />}
                  </button>
                </li>
              );
            })}
          </ul>
          {hasMore ? (
            <div className="px-4 py-4 sm:px-6 min-[901px]:px-5">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                aria-busy={loadingMore}
                className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) px-3 text-sm font-semibold text-(color:--ash-800) hover:bg-(--ash-100) disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-(color:--ink)"
              >
                {loadingMore ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
                {loadingMore ? t("loadingMore") : t("loadMore")}
              </button>
            </div>
          ) : null}
          </>
        ) : (
          <p role="status" className="border-t border-(color:--line) px-4 py-6 text-sm text-(color:--muted) sm:px-6 min-[901px]:px-5">{t("noResults")}</p>
        )
      ) : null}
    </aside>
  );
}
