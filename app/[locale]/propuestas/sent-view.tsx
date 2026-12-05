"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { SendHorizontal } from "lucide-react";
import "@/app/[locale]/lead-suite/lead-suite.css";
import { ReplyThreadDialog } from "@/app/[locale]/lead-suite/reply-thread";
import { Link } from "@/i18n/navigation";
import type { LeadContact } from "@/lib/lead-suite";
import type { AccountFilter, ChannelFilter, OutboxItem } from "@/lib/message-boxes";
import { ErrorBanner, LoadingState, PRIMARY_BUTTON } from "@/app/workspace/workspace-ui";
import { AccountChip, Badge, BoxBody, BoxEmpty, BoxFilters, BoxHeader, BoxList, BoxLoadMore, BoxPanel, BoxRow, BoxTabs, ChannelMark, useMessageBox, useShortDate } from "./box-parts";

// Outbox > Enviados: todo lo que el usuario mandó por WhatsApp y correo (más nuevo primero) para revisarlo. Abrir un mensaje muestra el hilo completo.

const SEARCH_DEBOUNCE_MS = 300;
const keyOf = (item: OutboxItem) => item.id;
const atOf = (item: OutboxItem) => item.at;

/** El hilo se abre con un contacto: el mensaje enviado se resalta dentro de la conversación. */
const asContact = (item: OutboxItem): LeadContact => ({ id: item.id, leadId: item.leadId, leadName: item.leadName, channel: item.channel, message: "", status: "contacted", notes: "", contactedAt: item.at, created: item.at });

export function SentView() {
  const t = useTranslations("MessageBoxes");
  const shortDate = useShortDate();
  const [account, setAccount] = useState<AccountFilter>("all");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [query, setQuery] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [open, setOpen] = useState<LeadContact | null>(null);
  const box = useMessageBox<OutboxItem>({ endpoint: "outbox", account, channel, q: searchQ, keyOf, atOf });
  const { items, meta } = box;
  const filtered = account !== "all" || channel !== "all" || Boolean(searchQ);
  const effectiveAccount = meta?.account ?? account;

  // La búsqueda corre en el servidor (encuentra también lo que todavía no se cargó).
  useEffect(() => {
    const next = query.trim();
    if (next === searchQ) return;
    const timer = window.setTimeout(() => setSearchQ(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, searchQ]);

  return (
    <BoxPanel labelledBy="outbox-title">
      <BoxHeader
        id="outbox-title"
        title={t("outbox.title")}
        tabs={<BoxTabs active="sent" />}
        count={items ? t("outbox.count", { count: items.length, plus: box.nextCursor ? "+" : "" }) : null}
        filters={(
          <>
            <BoxFilters account={effectiveAccount} accountOptions={meta?.accountOptions ?? []} onAccount={setAccount} channel={channel} onChannel={setChannel} />
            {meta && !meta.accountReady && effectiveAccount !== "all" ? <p role="status" className="mt-3 text-xs text-(color:--muted)">{t("accountPending")}</p> : null}
          </>
        )}
        search={{ value: query, onChange: setQuery, label: t("outbox.searchAria"), placeholder: t("outbox.searchPlaceholder") }}
      />

      {box.error && !items ? <BoxBody><ErrorBanner message={box.error} onRetry={() => void box.reload()} /></BoxBody> : null}
      {!items && !box.error ? <BoxBody><LoadingState label={t("outbox.sentLoading")} /></BoxBody> : null}

      {items && items.length === 0 ? (
        <BoxBody>
          <BoxEmpty Icon={SendHorizontal} title={t(filtered ? "outbox.sentEmptyFilteredTitle" : "outbox.sentEmptyTitle")} text={t(filtered ? "outbox.sentEmptyFilteredText" : "outbox.sentEmptyText")}>
            {filtered ? null : <Link href="/leadtita" className={`${PRIMARY_BUTTON} mt-5`}>{t("inbox.emptyCta")}</Link>}
          </BoxEmpty>
        </BoxBody>
      ) : null}

      {items && items.length > 0 ? (
        <>
          <BoxList label={t("outbox.sentListAria")}>
            {items.map((item) => (
              <BoxRow
                key={item.id}
                name={item.leadName}
                date={shortDate(item.at)}
                dateTime={item.at}
                meta={item.subject || undefined}
                preview={item.text}
                badges={<><Badge tone="lime">{t("statusSent")}</Badge><AccountChip account={item.account} /></>}
                channel={<ChannelMark channel={item.channel} />}
                buttonProps={{ "data-message": item.id, "aria-label": t("outbox.open", { name: item.leadName }), onClick: () => setOpen(asContact(item)) }}
              />
            ))}
          </BoxList>
          {box.nextCursor ? <BoxLoadMore loading={box.loadingMore} onClick={() => void box.loadMore()} /> : null}
          {box.error ? <BoxBody><ErrorBanner message={box.error} /></BoxBody> : null}
        </>
      ) : null}

      <ReplyThreadDialog target={open} onClose={() => setOpen(null)} />
    </BoxPanel>
  );
}
