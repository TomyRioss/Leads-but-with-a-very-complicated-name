"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FlaskConical } from "lucide-react";
import {
  confirmBox, dangerButton, errorBox, ghostButton, isUnauthorized, mutedText, type OnAction,
  okBox, ownerFetch, primaryButton, rightCell, smallButton, sortTheadClass, stateBox, statusPill, tableClass, tableWrap, tdClass,
  thClass, trClass, useFocusTrap, useOwnerFormat, useOwnerList,
} from "../ui";
import { ListToolbar, Pager } from "./list-controls";
import { SortableTh } from "./sortable-th";

type Subscription = {
  id: string;
  userId: string;
  userEmail: string;
  planId: string;
  status: string;
  priceArs: number;
  monthlyCredits: number;
  externalReference: string;
  isDemo: boolean;
  created: string;
};
type Pending = { kind: "status"; row: Subscription; status: "authorized" | "paused" | "cancelled"; message: string; success: string };

// Demo rows are dimmed (never the actions cell) so they read as outside the revenue numbers.
const dim = (row: Subscription) => (row.isDemo ? " opacity-55" : "");
const live = ["authorized", "paused", "pending"];
const statusValues = ["authorized", "paused", "pending", "canceled", "rejected", "creating"];

export default function SubscriptionsSection({ onUnauthorized, onAction }: { onUnauthorized: () => void; onAction?: OnAction }) {
  const t = useTranslations("Owner.subscriptions");
  const common = useTranslations("Owner.common");
  const { formatArs, formatDate, formatNumber, planName, statusLabel, errorText } = useOwnerFormat();
  const statusOptions = statusValues.map((value) => ({ value, label: statusLabel(value) }));
  const list = useOwnerList<Subscription>("/api/owner/subscriptions", t("loadError"), onUnauthorized, "status", "-created");
  const { data, loading, error, reload } = list;
  const sorting = { sort: list.sort, onSort: list.setSort };
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closePending = () => {
    setPending(null);
    window.setTimeout(() => openerRef.current?.focus(), 0);
  };
  useFocusTrap(dialogRef, pending !== null, closePending);

  const askStatus = (opener: HTMLElement, row: Subscription, status: "authorized" | "paused" | "cancelled") => {
    openerRef.current = opener;
    setNotice(null);
    const kind = status === "paused" ? "Pause" : status === "authorized" ? "Resume" : "Cancel";
    const values = { plan: planName(row.planId), email: row.userEmail || t("thisUser") };
    setPending({
      kind: "status", row, status,
      success: t(status === "paused" ? "paused" : status === "authorized" ? "resumed" : "cancelled"),
      message: t(`confirm${kind}`, values),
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
    if (result.ok) {
      const success = t(next ? "markedDemo" : "unmarkedDemo");
      setNotice({ kind: "ok", text: success });
      onAction?.(success);
      void reload();
    } else {
      setNotice({ kind: "error", text: errorText(result.data.error, common("actionError")) });
    }
  }

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    const { row } = pending;
    const body = { status: pending.status };
    const success = pending.success;
    const result = await ownerFetch(`/api/owner/subscriptions/${encodeURIComponent(row.id)}`, { method: "PATCH", body });
    setBusy(false);
    closePending();
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (result.ok) {
      setNotice({ kind: "ok", text: success });
      onAction?.(success);
      void reload();
    } else {
      setNotice({ kind: "error", text: errorText(result.data.error, common("actionError")) });
    }
  }

  return (
    <section aria-label={t("title")}>
      <ListToolbar title={t("title")} total={data?.totalItems} query={list.query} onQuery={list.setQuery} status={list.status} onStatus={list.setStatus} statusOptions={statusOptions} onRefresh={() => void reload()} />
      <p className={mutedText}>{t("managedExternally")}</p>
      {data?.mrrArs !== undefined && <p className={`${mutedText} mt-1`} data-testid="subscriptions-mrr">{t("mrr")}: <strong className="tabular-nums text-(color:--ink)">{formatArs(data.mrrArs)}</strong></p>}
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
      <div className={`${tableWrap}${loading ? " opacity-60 transition-opacity" : ""}`} aria-busy={loading}>
        <table className={tableClass}>
          <thead className={sortTheadClass}>
            <tr>
              <SortableTh {...sorting} column="created" kind="date" label={common("created")} />
              <th className={thClass} scope="col">{common("user")}</th>
              <SortableTh {...sorting} column="plan" label={common("plan")} />
              <SortableTh {...sorting} column="status" label={common("status")} />
              <SortableTh {...sorting} column="price" kind="number" label={t("price")} />
              <SortableTh {...sorting} column="monthlyCredits" kind="number" label={t("monthlyCredits")} />
              <th className={thClass} scope="col">{common("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((row) => (
              <tr className={trClass} key={row.id} data-demo={row.isDemo || undefined}>
                <td className={`${tdClass}${dim(row)}`} data-label={common("created")}>{formatDate(row.created)}</td>
                <td className={`${tdClass} break-all${dim(row)}`} data-label={common("user")}>{row.userEmail || "—"}</td>
                <td className={tdClass} data-label={common("plan")}><span className={dim(row).trim()}>{planName(row.planId)}</span>{row.isDemo && <span className={`${statusPill("demo")} ml-1.5`} data-testid="demo-badge">{t("demo")}</span>}</td>
                <td className={`${tdClass}${dim(row)}`} data-label={common("status")}><span className={statusPill(row.status)}>{statusLabel(row.status)}</span></td>
                <td className={`${tdClass} ${rightCell}${dim(row)}`} data-label={t("price")}>{formatArs(row.priceArs)}</td>
                <td className={`${tdClass} ${rightCell}${dim(row)}`} data-label={t("monthlyCredits")}>{formatNumber(row.monthlyCredits)}</td>
                <td className={tdClass} data-label={common("actions")}>
                  <div className="flex flex-wrap gap-1.5 max-md:justify-end">
                    {row.status === "authorized" && <button className={`${ghostButton} ${smallButton}`} type="button" disabled={busy} onClick={(event) => askStatus(event.currentTarget, row, "paused")}>{t("pause")}</button>}
                    {row.status === "paused" && <button className={`${ghostButton} ${smallButton}`} type="button" disabled={busy} onClick={(event) => askStatus(event.currentTarget, row, "authorized")}>{t("resume")}</button>}
                    {live.includes(row.status) && <button className={`${dangerButton} ${smallButton}`} type="button" disabled={busy} onClick={(event) => askStatus(event.currentTarget, row, "cancelled")}>{t("cancel")}</button>}
                    {!live.includes(row.status) && <span className={mutedText}>{common("noActions")}</span>}
                    <span className="h-0 basis-full max-md:hidden" aria-hidden="true" />
                    <button className={`${ghostButton} ${smallButton} inline-flex items-center gap-1.5`} type="button" aria-pressed={row.isDemo} disabled={busy} onClick={() => void toggleDemo(row)}>
                      <FlaskConical size={14} aria-hidden="true" />{row.isDemo ? t("unmarkDemo") : t("markDemo")}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data && loading && <p className={stateBox} role="status">{t("loading")}</p>}
        {data && data.items.length === 0 && !loading && <p className={stateBox}>{list.query || list.status ? common("noResultsFilter") : t("empty")}</p>}
      </div>
      <Pager page={list.page} totalPages={data?.totalPages ?? 1} loading={loading} onPage={list.setPage} />
    </section>
  );
}
