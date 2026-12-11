"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, Lock, MessageSquareText, Mail, Send } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import "@/app/[locale]/lead-suite/lead-suite.css";
import { ReplyThreadDialog } from "@/app/[locale]/lead-suite/reply-thread";
import { Link } from "@/i18n/navigation";
import type { LeadContact } from "@/lib/lead-suite";
import type { AccountFilter, ChannelFilter, OutboxItem } from "@/lib/message-boxes";
import type { ProposalFeedItem } from "@/lib/workspace/types";
import { CARD, ErrorBanner, FOCUS, LoadingState, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/app/workspace/workspace-ui";
import { AuthorLine } from "./author-line";
import { AccountChip, Badge, BoxBody, BoxFilters, BoxTabs, useMessageBox } from "./box-parts";
import { ProposalsSubsidebar } from "./proposals-subsidebar";

// Outbox > Enviados: todo lo que se mandó por WhatsApp y correo (más nuevo primero). MISMO layout que "Propuestas listas": lista a la izquierda
// (mismo componente de fila) y detalle a la derecha; abrir "Ver conversación" muestra el hilo completo.

const SEARCH_DEBOUNCE_MS = 300;
const keyOf = (item: OutboxItem) => item.id;
const atOf = (item: OutboxItem) => item.at;

/** El hilo se abre con un contacto: el mensaje enviado se resalta dentro de la conversación. */
const asContact = (item: OutboxItem): LeadContact => ({ id: item.id, leadId: item.leadId, leadName: item.leadName, channel: item.channel, message: "", status: "contacted", notes: "", contactedAt: item.at, created: item.at });

/** Un mensaje enviado con la forma de un ítem de "Propuestas listas": así se usa la misma fila y el mismo detalle. */
const asFeedItem = (item: OutboxItem): ProposalFeedItem => ({
  key: item.id, kind: "proposal", source: "proposal", id: item.id, channel: item.channel === "email" ? "gmail" : "whatsapp", leadName: item.leadName, to: item.to ?? "",
  subject: item.subject, body: item.text, status: "sent", error: "", sendAt: "", sentAt: item.at, date: item.at, author: item.author,
});

export function SentView() {
  const t = useTranslations("MessageBoxes");
  const p = useTranslations("Workspace.proposals");
  const format = useFormatter();
  const [account, setAccount] = useState<AccountFilter>("all");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [scope, setScope] = useState<"all" | "mine" | null>(null);
  const [query, setQuery] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [activeKey, setActiveKey] = useState("");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  const [thread, setThread] = useState<LeadContact | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const box = useMessageBox<OutboxItem>({ endpoint: "outbox", account, channel, q: searchQ, scope, keyOf, atOf });
  const { items, meta } = box;
  const filtered = account !== "all" || channel !== "all" || Boolean(searchQ);
  const effectiveAccount = meta?.account ?? account;
  const canToggle = Boolean(meta?.canToggleScope);
  const appliedScope = meta?.scope ?? "all";
  const showAuthor = canToggle && appliedScope === "all";

  const feed = useMemo(() => items?.map(asFeedItem) ?? null, [items]);
  const byKey = useMemo(() => new Map((items ?? []).map((item) => [item.id, item])), [items]);
  const activeItem = feed?.find((item) => item.key === activeKey) ?? feed?.[0] ?? null;
  const active = activeItem ? byKey.get(activeItem.key) ?? null : null;

  // La búsqueda corre en el servidor (encuentra también lo que todavía no se cargó).
  useEffect(() => {
    const next = query.trim();
    if (next === searchQ) return;
    const timer = window.setTimeout(() => setSearchQ(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, searchQ]);

  function select(item: ProposalFeedItem) {
    setActiveKey(item.key);
    setMobileView("detail");
    requestAnimationFrame(() => { if (backRef.current?.offsetParent) headingRef.current?.focus(); });
  }

  function backToList() {
    setMobileView("list");
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`button[data-key="${CSS.escape(activeItem?.key ?? "")}"]`)?.focus());
  }

  function displayDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  }

  const hasItems = Boolean(items?.length) || Boolean(items && searchQ);
  const showDetailMobile = mobileView === "detail" || !hasItems;
  const count = items ? t("outbox.count", { count: items.length, plus: box.nextCursor ? "+" : "" }) : "";

  return (
    <section aria-labelledby="proposals-title" className="min-[901px]:flex min-[901px]:items-start">
      <ProposalsSubsidebar
        items={feed}
        total={items?.length ?? 0}
        hasMore={Boolean(box.nextCursor)}
        loadingMore={box.loadingMore}
        onLoadMore={() => void box.loadMore()}
        activeKey={activeItem?.key ?? ""}
        unsaved={() => false}
        query={query}
        onQuery={setQuery}
        onSelect={select}
        title={t("outbox.title")}
        tabs={<BoxTabs active="sent" />}
        showAuthor={showAuthor}
        extraBadges={(item) => { const account = byKey.get(item.key)?.account; return account ? <AccountChip account={account} /> : null; }}
        filters={(
          <>
            <BoxFilters
              account={effectiveAccount}
              accountOptions={meta?.accountOptions ?? []}
              onAccount={setAccount}
              channel={channel}
              onChannel={setChannel}
              scope={canToggle ? { value: scope ?? appliedScope, onChange: setScope } : null}
            />
            {meta && !meta.accountReady && effectiveAccount !== "all" ? <p role="status" className="mt-3 text-xs text-(color:--muted)">{t("accountPending")}</p> : null}
          </>
        )}
        labels={{ count, searchAria: t("outbox.searchAria"), searchPlaceholder: t("outbox.searchPlaceholder"), listAria: t("outbox.sentListAria"), noResults: t("outbox.sentEmptyFilteredText") }}
        className={showDetailMobile && hasItems ? "max-[900px]:hidden" : ""}
      />

      <div className={`min-w-0 flex-1 px-4 pt-6 pb-16 sm:px-6 lg:px-10 min-[901px]:pt-8 ${showDetailMobile ? "" : "max-[900px]:hidden"}`}>
        {box.error ? <ErrorBanner message={box.error} onRetry={() => void box.reload()} /> : null}
        {!items && !box.error ? <LoadingState label={t("outbox.sentLoading")} /> : null}

        {items && items.length === 0 && !searchQ ? (
          <div className={`${CARD} flex flex-col items-center py-10 text-center`}>
            <span className="mb-3 grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink)" aria-hidden="true"><Send size={20} /></span>
            <h2 className="text-lg font-bold tracking-tight">{t(filtered ? "outbox.sentEmptyFilteredTitle" : "outbox.sentEmptyTitle")}</h2>
            <p className="mt-1 max-w-md text-sm text-(color:--muted)">{t(filtered ? "outbox.sentEmptyFilteredText" : "outbox.sentEmptyText")}</p>
            {filtered ? null : <Link href="/leadtita" className={`${PRIMARY_BUTTON} mt-5`}>{t("inbox.emptyCta")}<ArrowRight size={16} aria-hidden="true" /></Link>}
          </div>
        ) : null}

        {hasItems && active && activeItem ? (
          <div className="mx-auto max-w-3xl" data-sent-detail>
            <button ref={backRef} type="button" onClick={backToList} className={`mb-4 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-(color:--ash-800) hover:bg-(--ash-150) min-[901px]:hidden ${FOCUS}`}>
              <ArrowLeft size={16} aria-hidden="true" />{t("back")}
            </button>
            <div className="flex min-w-0 flex-col rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <h2 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight focus:outline-none">{active.leadName || activeItem.to}</h2>
                <AccountChip account={active.account} />
                <Badge tone="lime">{t("statusSent")}</Badge>
              </div>
              <p className="mt-1 text-xs text-(color:--muted)">{t("sentDetailAt", { date: displayDate(active.at) })}</p>

              <dl className="mt-4 space-y-2 border-b border-(color:--line) pb-4 text-sm">
                {showAuthor ? <AuthorLine author={active.author} /> : null}
                <div className="flex items-center gap-3">
                  <dt className="w-16 shrink-0 text-(color:--muted)">{t("detailTo")}</dt>
                  <dd className="flex min-w-0 items-center gap-1.5 truncate">
                    {active.channel === "whatsapp" ? <FaWhatsapp aria-hidden="true" className="shrink-0 text-(color:--ash-700)" /> : <Mail size={14} aria-hidden="true" className="shrink-0 text-(color:--ash-700)" />}
                    <span className="sr-only">{p(`channel.${activeItem.channel}`)}:</span><span className="truncate">{activeItem.to}</span>
                  </dd>
                </div>
                {active.channel === "email" && active.subject ? (
                  <div className="flex items-center gap-3">
                    <dt className="w-16 shrink-0 text-(color:--muted)">{t("detailSubject")}</dt>
                    <dd className="min-w-0 flex-1 truncate px-2 py-1 font-medium">{active.subject}</dd>
                  </div>
                ) : null}
              </dl>

              <label htmlFor="sent-body" className="sr-only">{t("detailBody")}</label>
              <textarea
                id="sent-body"
                value={active.text}
                readOnly
                aria-describedby="sent-readonly"
                rows={12}
                className="mt-4 min-h-64 w-full flex-1 cursor-default resize-y rounded-lg border border-(color:--line) bg-(--ash-50) p-4 text-sm leading-relaxed whitespace-pre-wrap text-(color:--ash-700) focus-visible:outline-2 focus-visible:outline-(color:--ink)"
              />

              <p id="sent-readonly" className="mt-4 flex items-center gap-2 text-sm text-(color:--muted)"><Lock size={15} aria-hidden="true" />{t("sentReadOnly")}</p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" className={SECONDARY_BUTTON} onClick={() => setThread(asContact(active))}>
                  <MessageSquareText size={16} aria-hidden="true" />{t("viewThread")}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {box.error && items ? <BoxBody><ErrorBanner message={box.error} /></BoxBody> : null}
      </div>

      <ReplyThreadDialog target={thread} onClose={() => setThread(null)} />
    </section>
  );
}
