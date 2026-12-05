"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FlaskConical, Link2, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat, XCircle } from "lucide-react";
import { Popover, usePopover } from "@/app/ui/popover";
import {
  confirmBox, errorBox, ghostButton, isUnauthorized, mutedText, type OnAction,
  okBox, ownerFetch, primaryButton, rightCell, smallButton, sortTheadClass, stateBox, statusPill, tableClass, tableWrap, tdClass,
  thClass, trClass, useFocusTrap, useOwnerFormat, useOwnerList,
} from "../ui";
import { ListToolbar, Pager } from "./list-controls";
import { SortableTh } from "./sortable-th";
import { SubscriptionDrawer, type DrawerMode, type Subscription } from "./subscription-drawer";

type StatusTarget = "authorized" | "paused" | "cancelled";
type Pending = { row: Subscription; status: StatusTarget; message: string; success: string };

// Demo rows are dimmed (never the actions cell) so they read as outside the revenue numbers.
const dim = (row: Subscription) => (row.isDemo ? " opacity-55" : "");
// Rows the owner can still edit or cancel: live ones plus a Mercado Pago link waiting for payment.
const editable = ["authorized", "paused", "pending", "creating"];
const statusValues = ["authorized", "paused", "pending", "canceled", "rejected", "creating"];
// globals.css gives every td nowrap + ellipsis + max-width 240px and the table a 1160px minimum: this table must fit the content width, so cells wrap and nothing is clipped.
const CELL = "md:px-2.5! md:min-w-0!";
const WRAP = "md:max-w-none! md:overflow-visible! md:whitespace-normal!";
const MENU_SURFACE = "min-w-56 rounded-xl border border-(color:--line) bg-(--paper) p-1 shadow-[0_18px_40px_-20px_rgb(23_25_24/0.35)]";
const MENU_ITEM = "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 text-left text-[13px] font-medium text-(color:--ink) hover:bg-(--ash-50) focus-visible:bg-(--ash-50) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(color:--ash-800) disabled:cursor-default disabled:opacity-60";
const MENU_DANGER = "text-[#8a1c12]! hover:bg-[#fff6f5]! focus-visible:bg-[#fff6f5]!";

type RowHandlers = {
  busy: boolean;
  onEdit: (opener: HTMLElement, row: Subscription, focusPlan: boolean) => void;
  onStatus: (opener: HTMLElement, row: Subscription, status: StatusTarget) => void;
  onDemo: (row: Subscription) => void;
  onCopyLink: (row: Subscription) => void;
};

/** Actions of one row: "Editar" stays visible; the rest (pause, change plan, payment link, demo, cancel) lives in the "⋯" menu. */
function RowActions({ row, handlers }: { row: Subscription; handlers: RowHandlers }) {
  const t = useTranslations("Owner.subscriptions");
  const menu = usePopover({ menu: true });
  const email = row.userEmail || t("thisUser");
  const canEdit = editable.includes(row.status);
  const run = (action: () => void) => { menu.close(); action(); };
  const opener = () => menu.anchorRef.current as HTMLElement;
  const label = t("rowMenu", { email });
  return (
    <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
      {canEdit && (
        <button className={`${ghostButton} ${smallButton}`} type="button" aria-label={t("editLabel", { email })} disabled={handlers.busy} onClick={(event) => handlers.onEdit(event.currentTarget, row, false)}>
          <Pencil size={14} aria-hidden="true" />{t("edit")}
        </button>
      )}
      <button {...menu.triggerProps} className={`${ghostButton} ${smallButton} w-9 px-0!`} type="button" aria-haspopup="menu" aria-label={label} title={label} data-testid="row-menu">
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      <Popover {...menu.popoverProps} role="menu" aria-label={label} placement="bottom-end" className={MENU_SURFACE}>
        {row.status === "authorized" && <button className={MENU_ITEM} type="button" role="menuitem" onClick={() => run(() => handlers.onStatus(opener(), row, "paused"))}><Pause size={15} aria-hidden="true" />{t("pause")}</button>}
        {row.status === "paused" && <button className={MENU_ITEM} type="button" role="menuitem" onClick={() => run(() => handlers.onStatus(opener(), row, "authorized"))}><Play size={15} aria-hidden="true" />{t("resume")}</button>}
        {canEdit && <button className={MENU_ITEM} type="button" role="menuitem" onClick={() => run(() => handlers.onEdit(opener(), row, true))}><Repeat size={15} aria-hidden="true" />{t("changePlan")}</button>}
        {row.status === "creating" && row.checkoutUrl && <button className={MENU_ITEM} type="button" role="menuitem" onClick={() => run(() => handlers.onCopyLink(row))}><Link2 size={15} aria-hidden="true" />{t("copyLink")}</button>}
        <button className={MENU_ITEM} type="button" role="menuitem" onClick={() => run(() => handlers.onDemo(row))}><FlaskConical size={15} aria-hidden="true" />{row.isDemo ? t("unmarkDemo") : t("markDemo")}</button>
        {canEdit && (
          <>
            <hr className="mx-2 my-1 border-0 border-t border-(color:--ash-150)" />
            <button className={`${MENU_ITEM} ${MENU_DANGER}`} type="button" role="menuitem" onClick={() => run(() => handlers.onStatus(opener(), row, "cancelled"))}><XCircle size={15} aria-hidden="true" />{t("cancelSubscription")}</button>
          </>
        )}
      </Popover>
    </div>
  );
}

export default function SubscriptionsSection({ onUnauthorized, onAction }: { onUnauthorized: () => void; onAction?: OnAction }) {
  const t = useTranslations("Owner.subscriptions");
  const common = useTranslations("Owner.common");
  const { formatArs, formatUsd, formatDate, formatNumber, planName, statusLabel, errorText } = useOwnerFormat();
  const statusOptions = statusValues.map((value) => ({ value, label: statusLabel(value) }));
  const list = useOwnerList<Subscription>("/api/owner/subscriptions", t("loadError"), onUnauthorized, "status", "-created");
  const { data, loading, error, reload } = list;
  const sorting = { sort: list.sort, onSort: list.setSort };
  const [pending, setPending] = useState<Pending | null>(null);
  const [drawer, setDrawer] = useState<DrawerMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const refocus = () => window.setTimeout(() => openerRef.current?.focus(), 0);
  const closePending = () => { setPending(null); refocus(); };
  const closeDrawer = () => { setDrawer(null); refocus(); };
  useFocusTrap(dialogRef, pending !== null, closePending);

  const succeed = (text: string) => {
    setNotice({ kind: "ok", text });
    onAction?.(text);
    void reload();
  };
  const display = (row: Subscription) => (row.planName && row.planName !== row.planId ? row.planName : planName(row.planId));

  const askStatus = (opener: HTMLElement, row: Subscription, status: StatusTarget) => {
    openerRef.current = opener;
    setNotice(null);
    const kind = status === "paused" ? "Pause" : status === "authorized" ? "Resume" : "Cancel";
    setPending({
      row, status,
      success: t(status === "paused" ? "paused" : status === "authorized" ? "resumed" : "cancelled"),
      message: t(`confirm${kind}`, { plan: display(row), email: row.userEmail || t("thisUser") }),
    });
  };

  async function toggleDemo(row: Subscription) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const next = !row.isDemo;
    const result = await ownerFetch(`/api/owner/subscriptions/${encodeURIComponent(row.id)}/demo`, { method: "PATCH", body: { isDemo: next } });
    setBusy(false);
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (result.ok) succeed(t(next ? "markedDemo" : "unmarkedDemo"));
    else setNotice({ kind: "error", text: errorText(result.data.error, common("actionError")) });
  }

  async function copyLink(row: Subscription) {
    try {
      await navigator.clipboard.writeText(row.checkoutUrl ?? "");
      setNotice({ kind: "ok", text: t("linkCopied") });
    } catch {
      setNotice({ kind: "error", text: common("actionError") });
    }
  }

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    const { row, success } = pending;
    const result = await ownerFetch(`/api/owner/subscriptions/${encodeURIComponent(row.id)}`, { method: "PATCH", body: { status: pending.status } });
    setBusy(false);
    closePending();
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (result.ok) succeed(success);
    else setNotice({ kind: "error", text: errorText(result.data.error, common("actionError")) });
  }

  const handlers: RowHandlers = {
    busy,
    onEdit: (opener, row, focusPlan) => { openerRef.current = opener; setNotice(null); setDrawer({ kind: "edit", row, focusPlan }); },
    onStatus: askStatus,
    onDemo: (row) => void toggleDemo(row),
    onCopyLink: (row) => void copyLink(row),
  };

  const newButton = (
    <button className={`${primaryButton} w-full gap-1.5 sm:w-auto`} type="button" onClick={(event) => { openerRef.current = event.currentTarget; setNotice(null); setDrawer({ kind: "create" }); }}>
      <Plus size={15} aria-hidden="true" />{t("newSubscription")}
    </button>
  );

  return (
    <section aria-label={t("title")}>
      <ListToolbar title={t("title")} total={data?.totalItems} query={list.query} onQuery={list.setQuery} status={list.status} onStatus={list.setStatus} statusOptions={statusOptions} onRefresh={() => void reload()} action={newButton} />
      <p className={mutedText}>{t("intro")}</p>
      {data?.mrrArs !== undefined && (
        <p className={`${mutedText} mt-1`} data-testid="subscriptions-mrr">
          {t("mrr")}: <strong className="tabular-nums text-(color:--ink)">{formatArs(data.mrrArs)}</strong>
          {data.mrrUsd !== undefined && <> · <span className="tabular-nums" data-testid="subscriptions-mrr-usd">{t("mrrUsd", { value: formatUsd(data.mrrUsd) })}</span></>}
        </p>
      )}
      {error && <p className={errorBox} role="alert">{error}</p>}
      {notice && <p className={notice.kind === "ok" ? okBox : errorBox} role={notice.kind === "ok" ? "status" : "alert"}>{notice.text}</p>}
      {pending && (
        <div ref={dialogRef} className={`${confirmBox} mb-3.5`} role="alertdialog" aria-label={common("confirmAction")}>
          <p className="m-0 text-[13px] font-semibold">{pending.message}</p>
          <div className="flex flex-wrap gap-2">
            <button className={primaryButton} type="button" disabled={busy} onClick={() => void confirm()}>{busy ? common("saving") : common("confirm")}</button>
            <button className={ghostButton} type="button" disabled={busy} onClick={closePending} autoFocus>{common("back")}</button>
          </div>
        </div>
      )}
      <div className={`${tableWrap} mt-3.5${loading ? " opacity-60 transition-opacity" : ""}`} aria-busy={loading}>
        <table className={`${tableClass} md:min-w-0!`}>
          <thead className={sortTheadClass}>
            <tr>
              <SortableTh {...sorting} column="created" kind="date" label={common("created")} className={CELL} />
              <th className={`${thClass} ${CELL}`} scope="col">{common("user")}</th>
              <SortableTh {...sorting} column="plan" label={common("plan")} className={CELL} />
              <SortableTh {...sorting} column="status" label={common("status")} className={CELL} />
              <SortableTh {...sorting} column="price" kind="number" label={t("priceArs")} className={CELL} />
              <th className={`${thClass} ${CELL} text-right`} scope="col">{t("priceUsd")}</th>
              <SortableTh {...sorting} column="monthlyCredits" kind="number" label={t("monthlyCredits")} className={CELL} />
              <th className={`${thClass} ${CELL} text-right`} scope="col">{common("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((row) => (
              <tr className={trClass} key={row.id} data-demo={row.isDemo || undefined}>
                <td className={`${tdClass} ${CELL} whitespace-nowrap${dim(row)}`} data-label={common("created")}>{formatDate(row.created)}</td>
                <td className={`${tdClass} ${CELL} ${WRAP} break-all${dim(row)}`} data-label={common("user")}>{row.userEmail || "—"}</td>
                <td className={`${tdClass} ${CELL} ${WRAP}`} data-label={common("plan")}>
                  <span className={dim(row).trim()}>{display(row)}</span>
                  {row.billing && <span className="ml-1.5 text-[11px] text-(color:--muted)">{row.billing === "mercadopago" ? t("billingMp") : t("billingManual")}</span>}
                  {row.isDemo && <span className={`${statusPill("demo")} ml-1.5`} data-testid="demo-badge">{t("demo")}</span>}
                </td>
                <td className={`${tdClass} ${CELL}${dim(row)}`} data-label={common("status")}><span className={statusPill(row.status)}>{statusLabel(row.status)}</span></td>
                <td className={`${tdClass} ${CELL} ${rightCell}${dim(row)}`} data-label={t("priceArs")}>{row.priceArs > 0 ? formatArs(row.priceArs) : "—"}</td>
                <td className={`${tdClass} ${CELL} ${rightCell}${dim(row)}`} data-label={t("priceUsd")}>{row.priceUsd ? formatUsd(row.priceUsd) : "—"}</td>
                <td className={`${tdClass} ${CELL} ${rightCell}${dim(row)}`} data-label={t("monthlyCredits")}>{formatNumber(row.monthlyCredits)}</td>
                <td className={`${tdClass} ${CELL} ${WRAP} md:w-px`} data-label={common("actions")}><RowActions row={row} handlers={handlers} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data && loading && <p className={stateBox} role="status">{t("loading")}</p>}
        {data && data.items.length === 0 && !loading && <p className={stateBox}>{list.query || list.status ? common("noResultsFilter") : t("empty")}</p>}
      </div>
      <Pager page={list.page} totalPages={data?.totalPages ?? 1} loading={loading} onPage={list.setPage} />
      {drawer && <SubscriptionDrawer mode={drawer} onClose={closeDrawer} onSaved={succeed} onUnauthorized={onUnauthorized} />}
    </section>
  );
}
