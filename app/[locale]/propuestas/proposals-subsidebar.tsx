"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { LeadtitaMessageStatus, ProposalFeedItem, ProposalStatus } from "@/lib/workspace/types";
import { AuthorChip, Badge, BoxHeader, BoxList, BoxLoadMore, BoxRow, ChannelMark, useShortDate, type BadgeTone } from "./box-parts";

const PROPOSAL_TONE: Record<ProposalStatus, BadgeTone> = { draft: "neutral", sent: "lime", failed: "danger" };

const SCHEDULED_TONE: Record<LeadtitaMessageStatus, BadgeTone> = {
  scheduled: "neutral",
  queued: "neutral",
  sending: "strong",
  sent: "lime",
  delivered: "lime",
  failed: "danger",
  cancelled: "muted",
};

/** Chip de estado: propuestas (editables) usan status.*; mensajes programados de Leadtita, un solo chip "Leadtita · <estado>". */
export function StatusChip({ kind, status }: { kind: ProposalFeedItem["kind"]; status: ProposalFeedItem["status"] }) {
  const t = useTranslations("Workspace.proposals");
  const scheduled = kind === "scheduled";
  const tone = (scheduled ? SCHEDULED_TONE[status as LeadtitaMessageStatus] : PROPOSAL_TONE[status as ProposalStatus]) ?? "neutral";
  const label = scheduled
    ? t("scheduledChip", { status: t(`leadtitaStatus.${status as LeadtitaMessageStatus}`) })
    : t(`status.${status as ProposalStatus}`);
  return <Badge tone={tone}>{label}</Badge>;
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
  /** Título de la página y pestañas del Outbox (propuestas listas / enviados). */
  title?: string;
  tabs?: ReactNode;
  className?: string;
  /** Filtros (alcance y canal) bajo el contador: en ambas pestañas del Outbox van en el mismo lugar. */
  filters?: ReactNode;
  /** Muestra quién envió cada ítem (modo Todos de dueño/admin). */
  showAuthor?: boolean;
  /** Textos propios de otra lista que usa este mismo panel (Enviados). */
  extraBadges?: (item: ProposalFeedItem) => ReactNode;
  labels?: { count: string; searchAria: string; searchPlaceholder: string; listAria: string; noResults: string };
};

export function ProposalsSubsidebar({ items, total, hasMore, loadingMore, onLoadMore, activeKey, unsaved, query, onQuery, onSelect, filterChip, title, tabs, className = "", filters, showAuthor, labels, extraBadges }: Props) {
  const t = useTranslations("Workspace.proposals");
  const shortDate = useShortDate();

  return (
    <aside
      aria-label={t("subsidebarAria")}
      className={`flex w-full flex-col bg-(--paper) text-(color:--ink) max-[900px]:border-b max-[900px]:border-(color:--line) min-[901px]:sticky min-[901px]:top-[var(--campaign-banner-h,0px)] min-[901px]:h-[calc(100dvh-var(--campaign-banner-h,0px))] min-[901px]:w-80 min-[901px]:shrink-0 min-[901px]:overflow-y-auto min-[901px]:border-r min-[901px]:border-(color:--line) ${className}`}
    >
      <BoxHeader
        dense
        id="proposals-title"
        title={title ?? t("title")}
        tabs={tabs}
        count={items ? labels?.count ?? t("count", { count: total }) : null}
        chip={filterChip}
        filters={filters}
        search={items && (items.length || query) ? { value: query, onChange: onQuery, label: labels?.searchAria ?? t("searchAria"), placeholder: labels?.searchPlaceholder ?? t("searchPlaceholder") } : null}
      />

      {items && (items.length || query) ? (
        items.length ? (
          <>
            <BoxList label={labels?.listAria ?? t("listAria")}>
              {items.map((item) => (
                <BoxRow
                  key={item.key}
                  dense
                  name={item.leadName || item.to}
                  date={shortDate(item.date)}
                  dateTime={item.date}
                  meta={<><span className="sr-only">{t(`channel.${item.channel}`)}:</span>{item.to}</>}
                  badges={(
                    <>
                      <StatusChip kind={item.kind} status={item.status} />
                      {item.kind === "proposal" && !labels ? <Badge tone={item.source === "leadtita" ? "outlineLime" : "outline"}>{t(`source.${item.source}`)}</Badge> : null}
                      {extraBadges?.(item)}
                      {showAuthor ? <AuthorChip author={item.author} /> : null}
                      {unsaved(item) ? <span className="text-[11px] text-(color:--muted)">{t("unsaved")}</span> : null}
                    </>
                  )}
                  channel={<ChannelMark channel={item.channel === "whatsapp" ? "whatsapp" : "gmail"} decorative />}
                  current={item.key === activeKey}
                  buttonProps={{ "data-key": item.key, onClick: () => onSelect(item) }}
                />
              ))}
            </BoxList>
            {hasMore ? <BoxLoadMore dense loading={loadingMore} onClick={onLoadMore} label={t("loadMore")} loadingLabel={t("loadingMore")} /> : null}
          </>
        ) : (
          <p role="status" className="border-t border-(color:--line) px-4 py-6 text-sm text-(color:--muted) sm:px-6 min-[901px]:px-5">{labels?.noResults ?? t("noResults")}</p>
        )
      ) : null}
    </aside>
  );
}
