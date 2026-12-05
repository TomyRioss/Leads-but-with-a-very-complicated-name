"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowLeft, ArrowRightLeft, Bot, CalendarClock, Download, FileSpreadsheet, FileText, LoaderCircle, Mail, Megaphone, MessageCircle, NotebookPen, Pencil, RefreshCw, Search, Sparkles,
  Undo2, UserCheck, UserCog, UserMinus, UserPlus, UserSearch, UserX,
} from "lucide-react";
import { TEAM_ACTIONS } from "@/lib/teams";
import {
  controlClass, countBadge, errorBox, ghostButton, isUnauthorized, mutedText, ownerFetch, sectionHead, sectionTitle, stateBox, titleDot, useOwnerFormat,
} from "../ui";
import { Pager } from "./list-controls";

// Mirrors lib/server/owner-teams.ts (kept local: that module is server-only).
export type TeamActivityItem = {
  id: string; actorId: string; actorName: string; actorEmail: string; role: string; action: string; targetType: string; targetId: string; credits: number;
  meta: Record<string, string | number | boolean>; created: string;
};
type TeamActivityMember = { id: string; name: string; email: string; role: string };
type TeamActivityPage = {
  business: { id: string; name: string };
  members: TeamActivityMember[];
  items: TeamActivityItem[];
  page: number;
  totalPages: number;
  totalItems: number;
  unavailable: boolean;
};

type Icon = ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
const ICONS: Record<string, Icon> = {
  lead_search: Search, people_search: UserSearch, lead_analysis: Sparkles, leadtita_message: Bot, lead_status_change: ArrowRightLeft, lead_update: Pencil,
  lead_contact_note: NotebookPen, message_sent_whatsapp: MessageCircle, message_sent_email: Mail, message_scheduled: CalendarClock, campaign_create: Megaphone,
  proposal_create: FileText, export_csv: Download, export_xlsx: Download, invite_created: UserPlus, invite_revoked: UserX, member_joined: UserCheck,
  member_updated: UserCog, member_removed: UserMinus, business_switch: ArrowRightLeft, credits_refund: Undo2,
};

export const rolePill = (role: string) =>
  `inline-block rounded-full px-[7px] py-0.5 text-[10px] font-bold ${role === "owner" ? "bg-(--ash-950) text-(color:--lime)" : role === "admin" ? "bg-(--lime) text-(color:--ink)" : "bg-(--ash-200) text-(color:--ash-800)"}`;

export default function TeamsActivity({ businessId, onBack, onUnauthorized }: { businessId: string; onBack: () => void; onUnauthorized: () => void }) {
  const t = useTranslations("Owner.teams");
  const common = useTranslations("Owner.common");
  const { formatNumber, formatDateTime, errorText } = useOwnerFormat();
  const [member, setMember] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TeamActivityPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const unauthorizedRef = useRef(onUnauthorized);
  useEffect(() => { unauthorizedRef.current = onUnauthorized; });

  const filterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (member) params.set("member", member);
    if (action) params.set("action", action);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params;
  }, [member, action, from, to]);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    const params = filterParams();
    params.set("page", String(page));
    const result = await ownerFetch<TeamActivityPage>(`/api/owner/teams/${encodeURIComponent(businessId)}/activity?${params}`);
    if (id !== requestId.current) return;
    setLoading(false);
    if (isUnauthorized(result.status)) return unauthorizedRef.current();
    if (result.ok) { setData(result.data); setError(""); }
    else setError(result.status === 404 ? t("activity.notFound") : errorText(result.data.error, t("activity.loadError")));
  }, [businessId, filterParams, page, errorText, t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when a filter or the page changes; state set after await
  useEffect(() => { void load(); }, [load]);

  // Every filter change starts a new request: show the loading state from the event, not from the effect.
  const refetch = (apply: () => void) => { setLoading(true); setPage(1); apply(); };
  const filtered = Boolean(member || action || from || to);
  const exportParams = filterParams();
  exportParams.set("type", "activity");
  exportParams.set("business", businessId);

  const actionLabel = (value: string) => (t.has(`actions.${value}`) ? t(`actions.${value}`) : value);
  const roleLabel = (value: string) => (t.has(`roles.${value}`) ? t(`roles.${value}`) : value);
  const metaText = (meta: TeamActivityItem["meta"]) => Object.entries(meta).map(([key, value]) => `${key}: ${String(value)}`);

  return (
    <section aria-label={t("activity.title")}>
      <div className={sectionHead}>
        <div className="grid gap-1">
          <button type="button" className="inline-flex min-h-9 w-fit cursor-pointer items-center gap-1.5 rounded border-0 bg-transparent p-0 text-xs font-semibold text-(color:--ash-800) underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ash-950)" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden="true" /> {t("activity.back")}
          </button>
          <h1 className={sectionTitle}>{data?.business.name || t("activity.title")}<span className={titleDot} aria-hidden="true">.</span>{data && <span className={countBadge}>{formatNumber(data.totalItems)}</span>}</h1>
          <p className={`${mutedText} m-0`}>{t("activity.intro")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a className={`${ghostButton} no-underline`} href={`/api/owner/teams/export?${exportParams}`} download><Download size={15} aria-hidden="true" /> {t("exportCsv")}</a>
          <a className={`${ghostButton} no-underline`} href={`/api/owner/teams/export?${exportParams}&format=xlsx`} download><FileSpreadsheet size={15} aria-hidden="true" /> {t("exportXlsx")}</a>
          <button className={ghostButton} type="button" onClick={() => { setLoading(true); void load(); }}><RefreshCw size={15} aria-hidden="true" /> {common("refresh")}</button>
        </div>
      </div>

      <div className="@container mb-3.5 grid gap-2 rounded-[10px] border border-(color:--line) bg-(--paper) p-3.5 @xl:grid-cols-[repeat(2,minmax(0,1fr))_auto_auto_auto] @xl:items-end">
        <label className="grid gap-1 text-[11px] font-semibold text-(color:--muted)">{t("activity.member")}
          <select className={controlClass} value={member} onChange={(event) => refetch(() => setMember(event.target.value))}>
            <option value="">{t("activity.allMembers")}</option>
            {data?.members.map((item) => <option key={item.id} value={item.id}>{item.name || item.email} · {roleLabel(item.role)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-semibold text-(color:--muted)">{t("activity.action")}
          <select className={controlClass} value={action} onChange={(event) => refetch(() => setAction(event.target.value))}>
            <option value="">{t("activity.allActions")}</option>
            {TEAM_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-semibold text-(color:--muted)">{t("activity.from")}
          <input className={`${controlClass} @xl:w-40`} type="date" value={from} max={to || undefined} onChange={(event) => refetch(() => setFrom(event.target.value))} />
        </label>
        <label className="grid gap-1 text-[11px] font-semibold text-(color:--muted)">{t("activity.to")}
          <input className={`${controlClass} @xl:w-40`} type="date" value={to} min={from || undefined} onChange={(event) => refetch(() => setTo(event.target.value))} />
        </label>
        {filtered && <button type="button" className="min-h-10 cursor-pointer rounded border-0 bg-transparent px-2 text-xs font-semibold underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ash-950)" onClick={() => refetch(() => { setMember(""); setAction(""); setFrom(""); setTo(""); })}>{t("activity.clear")}</button>}
      </div>

      {error && <p className={errorBox} role="alert">{error}</p>}
      {data?.unavailable && <p className={errorBox} role="status">{t("activity.unavailable")}</p>}
      {loading && !data && <p className={stateBox} role="status"><LoaderCircle className="animate-spin" size={16} aria-hidden="true" /> {common("loading")}</p>}
      {data && !data.unavailable && data.items.length === 0 && !loading && <p className={`${stateBox} justify-center rounded-[10px] border border-dashed border-(color:--ash-300) bg-(--paper)`}>{filtered ? t("activity.emptyFilter") : t("activity.empty")}</p>}

      {data && data.items.length > 0 && (
        <ol className={`m-0 grid list-none gap-0 rounded-[10px] border border-(color:--line) bg-(--paper) p-0${loading ? " opacity-60 transition-opacity" : ""}`} aria-busy={loading}>
          {data.items.map((item) => {
            const Icon = ICONS[item.action] ?? Sparkles;
            const meta = metaText(item.meta);
            return (
              <li key={item.id} className="flex items-start gap-3 border-b border-(color:--ash-150) px-3.5 py-3 last:border-b-0">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-(--ash-150) text-(color:--ash-800)"><Icon size={16} aria-hidden={true} /></span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-[13px] font-semibold text-(color:--ink)">{actionLabel(item.action)}</span>
                    <time className="text-[11px] text-(color:--muted) tabular-nums" dateTime={item.created}>{formatDateTime(item.created)}</time>
                    {item.credits !== 0 && <span className="rounded-full bg-(--ash-950) px-2 py-0.5 text-[10px] font-bold tabular-nums text-(color:--lime)">{t("activity.credits", { count: formatNumber(item.credits) })}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-(color:--ash-700)">
                    <span className="break-all">{item.actorName || item.actorEmail || t("activity.unknownActor")}</span>
                    {item.role && <span className={rolePill(item.role)}>{roleLabel(item.role)}</span>}
                  </span>
                  {meta.length > 0 && <span className="flex flex-wrap gap-1 pt-0.5">{meta.map((entry) => <span key={entry} className="max-w-full break-all rounded bg-(--ash-100) px-1.5 py-0.5 font-mono text-[10px] text-(color:--ash-800)">{entry}</span>)}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {data && <Pager page={data.page} totalPages={data.totalPages} loading={loading} onPage={(next) => { setLoading(true); setPage(next); }} />}
    </section>
  );
}
