"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Info, Inbox } from "lucide-react";
import "@/app/[locale]/lead-suite/lead-suite.css";
import { ReplyThreadDialog, type SharedChat } from "@/app/[locale]/lead-suite/reply-thread";
import { Link } from "@/i18n/navigation";
import type { AccountFilter, ChannelFilter, InboxItem } from "@/lib/message-boxes";
import { ErrorBanner, LoadingState, PRIMARY_BUTTON } from "@/app/workspace/workspace-ui";
import { AccountChip, Badge, BoxBody, BoxEmpty, BoxFilters, BoxHeader, BoxList, BoxLoadMore, BoxPanel, BoxRow, ChannelMark, useMessageBox, useShortDate } from "../box-parts";

// Inbox de "Mis propuestas": conversaciones donde un lead respondió (una por lead, la respuesta más reciente primero). Al abrir una se ve el hilo
// completo y se puede contestar (mismo modal que "Respuestas recientes" de Lead Suite). Dueño y admin ven además los chats de los vendedores que
// compartieron su WhatsApp (filtro por vendedor); con "administración" pueden tomar el control y responder por el número del vendedor.

// Módulo, no en el render: el hook recarga si cambian.
const keyOf = (item: InboxItem) => item.contact.leadId;
const atOf = (item: InboxItem) => item.contact.contactedAt;

/** Foto de perfil del lead (la API la sirve desde la sesión de WhatsApp que tiene el chat; sin foto la vista usa iniciales). */
const avatarOf = (item: InboxItem) => (item.contact.channel === "whatsapp"
  ? `/api/lead-suite/inbox/avatar?${new URLSearchParams({ leadId: item.contact.leadId, account: item.account, ...(item.senderId ? { sender: item.senderId } : {}) })}`
  : undefined);
const contactLine = (item: InboxItem) => [item.lead?.phone, item.lead?.email, item.lead?.website].filter(Boolean).join(" · ");

export function InboxView() {
  const t = useTranslations("MessageBoxes");
  const shortDate = useShortDate();
  const [account, setAccount] = useState<AccountFilter>("all");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [query, setQuery] = useState("");
  const [seller, setSeller] = useState("all");
  const [open, setOpen] = useState<InboxItem | null>(null);
  const box = useMessageBox<InboxItem>({ endpoint: "inbox", account, channel, seller, keyOf, atOf });
  const { items, meta } = box;
  const search = query.trim().toLowerCase();
  // La API del Inbox no busca: el buscador filtra las conversaciones ya cargadas (nombre y texto de la respuesta).
  const shown = useMemo(
    () => (items && search ? items.filter((item) => `${item.contact.leadName} ${item.preview} ${contactLine(item)} ${item.seller?.name ?? ""}`.toLowerCase().includes(search)) : items),
    [items, search],
  );
  const filtered = account !== "all" || channel !== "all" || seller !== "all" || Boolean(search);
  const shared: SharedChat | null = open?.seller ? { sellerId: open.seller.id, sellerName: open.seller.name, canManage: open.seller.canManage, lead: open.lead } : null;
  // El servidor fuerza la cuenta según el rol: lo que muestra el alternador es lo que se aplicó.
  const effectiveAccount = meta?.account ?? account;

  return (
    <BoxPanel labelledBy="inbox-title">
      <BoxHeader
        id="inbox-title"
        title={t("inbox.title")}
        count={shown ? t("inbox.count", { count: shown.length, plus: box.nextCursor ? "+" : "" }) : null}
        filters={(
          <>
            <BoxFilters account={effectiveAccount} accountOptions={meta?.accountOptions ?? []} onAccount={setAccount} channel={channel} onChannel={setChannel} sellerFilter={meta?.sellers ? { sellers: meta.sellers, seller, onSeller: setSeller } : undefined} />
            {meta && !meta.accountReady && effectiveAccount !== "all" ? <p role="status" className="mt-3 text-xs text-(color:--muted)">{t("accountPending")}</p> : null}
          </>
        )}
        search={{ value: query, onChange: setQuery, label: t("inbox.searchAria"), placeholder: t("inbox.searchPlaceholder") }}
      />

      {/* Gmail solo tiene el permiso de enviar: las respuestas por correo no se leen. Se avisa en vez de mostrar una bandeja que parece completa. */}
      {channel !== "whatsapp" ? (
        <div className="border-t border-(color:--line) px-4 py-3 sm:px-6">
          <p role="note" data-testid="inbox-email-note" className="flex items-start gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) px-3 py-2.5 text-xs leading-relaxed text-(color:--ash-700)">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />{t("inbox.emailNote")}
          </p>
        </div>
      ) : null}

      {box.error && !items ? <BoxBody><ErrorBanner message={box.error} onRetry={() => void box.reload()} /></BoxBody> : null}
      {!items && !box.error ? <BoxBody><LoadingState label={t("inbox.loading")} /></BoxBody> : null}

      {shown && shown.length === 0 ? (
        <BoxBody>
          <BoxEmpty Icon={Inbox} title={t(filtered ? "inbox.emptyFilteredTitle" : "inbox.emptyTitle")} text={t(filtered ? "inbox.emptyFilteredText" : "inbox.emptyText")}>
            {filtered ? null : <Link href="/leadtita" className={`${PRIMARY_BUTTON} mt-5`}>{t("inbox.emptyCta")}<ArrowRight size={16} aria-hidden="true" /></Link>}
          </BoxEmpty>
        </BoxBody>
      ) : null}

      {shown && shown.length > 0 ? (
        <>
          <BoxList label={t("inbox.listAria")}>
            {shown.map((item) => {
              const contact = item.contact;
              return (
                <BoxRow
                  key={item.key}
                  name={contact.leadName}
                  date={shortDate(contact.contactedAt)}
                  dateTime={contact.contactedAt}
                  meta={contactLine(item) || undefined}
                  avatarSrc={avatarOf(item)}
                  preview={item.preview || t("inbox.noText")}
                  badges={(
                    <>
                      <Badge tone="outlineLime">{t("statusReplied")}</Badge>
                      {item.seller ? <Badge tone="tintLime" data-account="seller">{t(item.seller.canManage ? "sellerChipManage" : "sellerChip", { name: item.seller.name || t("sellerUnnamed") })}</Badge> : <AccountChip account={item.account} />}
                    </>
                  )}
                  channel={<ChannelMark channel={contact.channel === "email" ? "email" : "whatsapp"} />}
                  buttonProps={{ "data-lead": contact.leadId, "aria-label": t("inbox.open", { name: contact.leadName }), onClick: () => setOpen(item) }}
                />
              );
            })}
          </BoxList>
          {box.nextCursor ? <BoxLoadMore loading={box.loadingMore} onClick={() => void box.loadMore()} /> : null}
          {box.error ? <BoxBody><ErrorBanner message={box.error} /></BoxBody> : null}
        </>
      ) : null}

      <ReplyThreadDialog target={open?.contact ?? null} shared={shared} onClose={() => setOpen(null)} />
    </BoxPanel>
  );
}
