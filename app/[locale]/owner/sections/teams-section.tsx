"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, Download, LoaderCircle, RefreshCw, TriangleAlert, Wallet } from "lucide-react";
import {
  cardClass, countBadge, errorBox, ghostButton, isUnauthorized, mutedText, ownerFetch, rightCell, sectionHead, sectionTitle, smallButton, sortTheadClass, stateBox,
  tableClass, tableWrap, tdClass, thClass, titleDot, trClass, useOwnerFormat, type ListSort,
} from "../ui";
import { Pager } from "./list-controls";
import { SortableTh } from "./sortable-th";
import TeamsActivity, { rolePill } from "./teams-activity";

// Mirrors lib/server/owner-teams.ts (kept local: that module is server-only).
const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];
type Seller = {
  userId: string; name: string; email: string; businessId: string; businessName: string; role: "admin" | "seller"; credits: number; searches: number; leads: number;
  whatsapp: number; emails: number; statusChanges: number; actions: number; lastActivity: string; monthlyCap: number; spentMonth: number;
};
type TeamBusiness = {
  businessId: string; name: string; ownerEmail: string; ownerName: string; admins: number; sellers: number; actions: number; memberCredits: number; ownerCredits: number; lastActivity: string;
};
type Overview = {
  range: Range;
  generatedAt: string;
  truncated: boolean;
  unavailable: string[];
  kpis: {
    teamBusinesses: number; admins: number; sellers: number; memberAccounts: number; activeSellers: number; invitesCreated: number; invitesAccepted: number; invitesExpired: number;
    acceptanceRate: number | null; creditsMembers: number; creditsOwners: number; messagesWhatsapp: number; messagesEmail: number;
  };
  sellers: Seller[];
  businesses: TeamBusiness[];
  alerts: {
    capReached: { userId: string; name: string; email: string; businessId: string; businessName: string; cap: number; spent: number; percent: number }[];
    expiredInvites: { id: string; businessId: string; businessName: string; role: string; kind: string; email: string; expiresAt: string }[];
    expiredInvitesTotal: number;
    inactiveSellers: { userId: string; name: string; email: string; businessId: string; businessName: string; lastActivity: string }[];
  };
};

const PAGE_SIZE = 15;
const segment = "min-h-9 cursor-pointer rounded-md border-0 px-3 text-xs! font-semibold! focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(color:--ash-950)";
const blockTitle = "m-0 flex flex-wrap items-center gap-2 text-[15px] font-semibold tracking-tight";

type SortValue = (row: Seller) => number | string;
const SELLER_SORTS: Record<string, SortValue> = {
  name: (row) => (row.name || row.email).toLowerCase(),
  business: (row) => row.businessName.toLowerCase(),
  role: (row) => row.role,
  credits: (row) => row.credits,
  searches: (row) => row.searches,
  leads: (row) => row.leads,
  whatsapp: (row) => row.whatsapp,
  emails: (row) => row.emails,
  statusChanges: (row) => row.statusChanges,
  cap: (row) => (row.monthlyCap > 0 ? row.spentMonth / row.monthlyCap : -1),
  lastActivity: (row) => (row.lastActivity ? Date.parse(row.lastActivity) : 0),
};

export default function TeamsSection({ onUnauthorized }: { onUnauthorized: () => void }) {
  const t = useTranslations("Owner.teams");
  const common = useTranslations("Owner.common");
  const { formatNumber, formatDate, formatDateTime, errorText } = useOwnerFormat();
  const [range, setRange] = useState<Range>(30);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<ListSort>("-credits");
  const [page, setPage] = useState(1);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    const result = await ownerFetch<Overview>(`/api/owner/teams?range=${range}`);
    if (id !== requestId.current) return;
    setLoading(false);
    if (isUnauthorized(result.status)) return onUnauthorized();
    if (result.ok) { setData(result.data); setError(""); }
    else setError(errorText(result.data.error, t("loadError")));
  }, [range, errorText, onUnauthorized, t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when the period changes; state set after await
  useEffect(() => { void load(); }, [load]);

  const sorted = useMemo(() => {
    if (!data) return [];
    const desc = sort.startsWith("-");
    const read = SELLER_SORTS[desc ? sort.slice(1) : sort] ?? SELLER_SORTS.credits;
    return [...data.sellers].sort((a, b) => {
      const left = read(a);
      const right = read(b);
      const order = typeof left === "string" && typeof right === "string" ? left.localeCompare(right) : Number(left) - Number(right);
      return desc ? -order : order;
    });
  }, [data, sort]);

  if (businessId) return <TeamsActivity businessId={businessId} onBack={() => setBusinessId(null)} onUnauthorized={onUnauthorized} />;

  const roleLabel = (value: string) => (t.has(`roles.${value}`) ? t(`roles.${value}`) : value);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const visible = sorted.slice((Math.min(page, pageCount) - 1) * PAGE_SIZE, Math.min(page, pageCount) * PAGE_SIZE);
  const sorting = { sort, onSort: (value: ListSort) => { setPage(1); setSort(value); } };
  const kpis = data?.kpis;
  const cards: [string, string, string?][] = kpis ? [
    [t("kpi.teamBusinesses"), formatNumber(kpis.teamBusinesses)],
    [t("kpi.admins"), formatNumber(kpis.admins)],
    [t("kpi.sellers"), formatNumber(kpis.sellers), t("kpi.sellersHint", { count: formatNumber(kpis.activeSellers) })],
    [t("kpi.memberAccounts"), formatNumber(kpis.memberAccounts)],
    [t("kpi.invitesCreated"), formatNumber(kpis.invitesCreated)],
    [t("kpi.invitesAccepted"), formatNumber(kpis.invitesAccepted), kpis.acceptanceRate === null ? t("kpi.noInvites") : t("kpi.acceptanceRate", { rate: Math.round(kpis.acceptanceRate * 100) })],
    [t("kpi.invitesExpired"), formatNumber(kpis.invitesExpired)],
    [t("kpi.creditsMembers"), formatNumber(kpis.creditsMembers)],
    [t("kpi.creditsOwners"), formatNumber(kpis.creditsOwners)],
    [t("kpi.messagesWhatsapp"), formatNumber(kpis.messagesWhatsapp)],
    [t("kpi.messagesEmail"), formatNumber(kpis.messagesEmail)],
  ] : [];
  const alertCount = data ? data.alerts.capReached.length + data.alerts.expiredInvitesTotal + data.alerts.inactiveSellers.length : 0;
  const person = (name: string, email: string) => name || email || "—";

  return (
    <section aria-label={t("title")} aria-busy={loading}>
      <div className={sectionHead}>
        <div className="grid gap-1">
          <h1 className={sectionTitle}>{t("title")}<span className={titleDot} aria-hidden="true">.</span></h1>
          <p className={`${mutedText} m-0`}>{t("intro")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex gap-1 rounded-lg border border-(color:--ash-300) bg-(--paper) p-0.5" role="group" aria-label={t("rangeLabel")}>
            {RANGES.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={range === value}
                onClick={() => { setPage(1); setRange(value); }}
                className={`${segment} ${range === value ? "bg-(--lime) text-(color:--ink)" : "bg-transparent text-(color:--ash-800) hover:bg-(--ash-100)"}`}
              >
                {t("rangeDays", { days: value })}
              </button>
            ))}
          </div>
          <button className={ghostButton} type="button" onClick={() => void load()} disabled={loading}>
            {loading ? <LoaderCircle className="animate-spin" size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />} {common("refresh")}
          </button>
        </div>
      </div>

      {error && <p className={errorBox} role="alert">{error}</p>}
      {!data && !error && <p className={stateBox} role="status"><LoaderCircle className="animate-spin" size={16} aria-hidden="true" /> {common("loading")}</p>}
      {data && data.unavailable.length > 0 && <p className={errorBox} role="status">{t("unavailable", { sources: data.unavailable.join(", ") })}</p>}
      {data?.truncated && <p className={errorBox} role="status">{t("truncated")}</p>}

      {data && (
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-3.5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {cards.map(([label, value, hint]) => (
              <div className={`${cardClass} @container`} key={label}>
                <dt className="text-[11px] font-semibold text-(color:--muted)">{label}</dt>
                <dd className="m-0 mt-1.5 text-[length:min(28px,14cqi)] font-[680] tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                {hint && <p className="m-0 mt-1 text-[11px] text-(color:--ash-700)">{hint}</p>}
              </div>
            ))}
          </dl>

          <div className={`${cardClass} grid gap-3`}>
            <h2 className={blockTitle}><TriangleAlert size={16} aria-hidden="true" /> {t("alerts.title")}<span className={countBadge}>{formatNumber(alertCount)}</span></h2>
            {alertCount === 0 && <p className={`${mutedText} m-0`}>{t("alerts.none")}</p>}
            {alertCount > 0 && (
              <div className="grid gap-3 lg:grid-cols-3">
                <div className="grid content-start gap-1.5">
                  <h3 className="m-0 flex items-center gap-1.5 text-xs font-semibold"><Wallet size={14} aria-hidden="true" /> {t("alerts.cap", { count: data.alerts.capReached.length })}</h3>
                  {data.alerts.capReached.length === 0 && <p className={`${mutedText} m-0`}>{t("alerts.noneCap")}</p>}
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {data.alerts.capReached.map((item) => (
                      <li key={`${item.businessId}:${item.userId}`} className="grid gap-0.5 rounded-lg bg-(--ash-50) px-2.5 py-2 text-xs">
                        <span className="break-all font-semibold">{person(item.name, item.email)}</span>
                        <span className="text-(color:--muted)">{item.businessName} · {t("alerts.capUsed", { spent: formatNumber(item.spent), cap: formatNumber(item.cap), percent: item.percent })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="grid content-start gap-1.5">
                  <h3 className="m-0 flex items-center gap-1.5 text-xs font-semibold"><Clock size={14} aria-hidden="true" /> {t("alerts.expired", { count: data.alerts.expiredInvitesTotal })}</h3>
                  {data.alerts.expiredInvitesTotal === 0 && <p className={`${mutedText} m-0`}>{t("alerts.noneExpired")}</p>}
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {data.alerts.expiredInvites.map((item) => (
                      <li key={item.id} className="grid gap-0.5 rounded-lg bg-(--ash-50) px-2.5 py-2 text-xs">
                        <span className="break-all font-semibold">{item.email || t(`inviteKinds.${item.kind}`)}</span>
                        <span className="text-(color:--muted)">{item.businessName} · {roleLabel(item.role)} · {t("alerts.expiredOn", { date: formatDate(item.expiresAt) })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="grid content-start gap-1.5">
                  <h3 className="m-0 flex items-center gap-1.5 text-xs font-semibold"><Clock size={14} aria-hidden="true" /> {t("alerts.inactive", { count: data.alerts.inactiveSellers.length })}</h3>
                  {data.alerts.inactiveSellers.length === 0 && <p className={`${mutedText} m-0`}>{t("alerts.noneInactive")}</p>}
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {data.alerts.inactiveSellers.map((item) => (
                      <li key={`${item.businessId}:${item.userId}`} className="grid gap-0.5 rounded-lg bg-(--ash-50) px-2.5 py-2 text-xs">
                        <span className="break-all font-semibold">{person(item.name, item.email)}</span>
                        <span className="text-(color:--muted)">{item.businessName} · {item.lastActivity ? t("alerts.lastSeen", { date: formatDate(item.lastActivity) }) : t("alerts.neverActive")}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className={sectionHead}>
              <h2 className={blockTitle}>{t("ranking.title")}<span className={countBadge}>{formatNumber(data.sellers.length)}</span></h2>
              <a className={`${ghostButton} no-underline`} href={`/api/owner/teams/export?type=sellers&range=${range}`} download><Download size={15} aria-hidden="true" /> {t("exportCsv")}</a>
            </div>
            <div className={tableWrap}>
              <table className={tableClass}>
                <thead className={sortTheadClass}>
                  <tr>
                    <SortableTh {...sorting} column="name" label={t("ranking.seller")} />
                    <SortableTh {...sorting} column="business" label={t("ranking.business")} />
                    <SortableTh {...sorting} column="role" label={t("ranking.role")} />
                    <SortableTh {...sorting} column="credits" kind="number" label={t("ranking.credits")} />
                    <SortableTh {...sorting} column="searches" kind="number" label={t("ranking.searches")} />
                    <SortableTh {...sorting} column="leads" kind="number" label={t("ranking.leads")} />
                    <SortableTh {...sorting} column="whatsapp" kind="number" label={t("ranking.whatsapp")} />
                    <SortableTh {...sorting} column="emails" kind="number" label={t("ranking.emails")} />
                    <SortableTh {...sorting} column="statusChanges" kind="number" label={t("ranking.statusChanges")} />
                    <SortableTh {...sorting} column="cap" kind="number" label={t("ranking.cap")} />
                    <SortableTh {...sorting} column="lastActivity" kind="date" label={t("ranking.lastActivity")} />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const percent = row.monthlyCap > 0 ? Math.min(100, Math.round((row.spentMonth / row.monthlyCap) * 100)) : 0;
                    return (
                      <tr className={trClass} key={`${row.businessId}:${row.userId}`}>
                        <td className={`${tdClass} max-md:flex-col max-md:items-end`} data-label={t("ranking.seller")}>
                          <span className="grid min-w-0 gap-0.5"><span className="break-all font-semibold">{row.name || row.email || "—"}</span>{row.name && <span className="break-all text-[11px] text-(color:--muted)">{row.email}</span>}</span>
                        </td>
                        <td className={tdClass} data-label={t("ranking.business")}>{row.businessName || "—"}</td>
                        <td className={tdClass} data-label={t("ranking.role")}><span className={rolePill(row.role)}>{roleLabel(row.role)}</span></td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.credits")}>{formatNumber(row.credits)}</td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.searches")}>{formatNumber(row.searches)}</td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.leads")}>{formatNumber(row.leads)}</td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.whatsapp")}>{formatNumber(row.whatsapp)}</td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.emails")}>{formatNumber(row.emails)}</td>
                        <td className={`${tdClass} ${rightCell}`} data-label={t("ranking.statusChanges")}>{formatNumber(row.statusChanges)}</td>
                        <td className={`${tdClass} min-w-32`} data-label={t("ranking.cap")}>
                          {row.monthlyCap > 0 ? (
                            <span className="grid w-full gap-1 max-md:w-40">
                              <span className="text-xs tabular-nums max-md:text-right">{formatNumber(row.spentMonth)} / {formatNumber(row.monthlyCap)}</span>
                              <span className="block h-1.5 w-full overflow-hidden rounded-full bg-(--ash-150)" role="img" aria-label={t("ranking.capPercent", { percent })}>
                                <span className={`block h-full rounded-full ${percent >= 80 ? "bg-(--ash-950)" : "bg-(--lime-dark)"}`} style={{ width: `${percent}%` }} />
                              </span>
                            </span>
                          ) : <span className={mutedText}>{t("ranking.noCap", { spent: formatNumber(row.spentMonth) })}</span>}
                        </td>
                        <td className={`${tdClass} whitespace-nowrap`} data-label={t("ranking.lastActivity")}>{row.lastActivity ? formatDateTime(row.lastActivity) : <span className={mutedText}>{t("ranking.neverActive")}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {data.sellers.length === 0 && <p className={stateBox}>{t("ranking.empty")}</p>}
            </div>
            <Pager page={Math.min(page, pageCount)} totalPages={pageCount} loading={loading} onPage={setPage} />
          </div>

          <div>
            <div className={sectionHead}>
              <h2 className={blockTitle}>{t("businesses.title")}<span className={countBadge}>{formatNumber(data.businesses.length)}</span></h2>
              <a className={`${ghostButton} no-underline`} href={`/api/owner/teams/export?type=businesses&range=${range}`} download><Download size={15} aria-hidden="true" /> {t("exportCsv")}</a>
            </div>
            <div className={tableWrap}>
              <table className={tableClass}>
                <thead className="max-md:sr-only">
                  <tr>
                    <th className={thClass} scope="col">{t("businesses.business")}</th>
                    <th className={thClass} scope="col">{t("businesses.owner")}</th>
                    <th className={`${thClass} ${rightCell}`} scope="col">{t("businesses.members")}</th>
                    <th className={`${thClass} ${rightCell}`} scope="col">{t("businesses.actions")}</th>
                    <th className={`${thClass} ${rightCell}`} scope="col">{t("businesses.memberCredits")}</th>
                    <th className={`${thClass} ${rightCell}`} scope="col">{t("businesses.ownerCredits")}</th>
                    <th className={thClass} scope="col">{t("businesses.lastActivity")}</th>
                    <th className={thClass} scope="col">{common("actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.businesses.map((row) => (
                    <tr className={trClass} key={row.businessId}>
                      <td className={`${tdClass} font-semibold`} data-label={t("businesses.business")}>{row.name || "—"}</td>
                      <td className={tdClass} data-label={t("businesses.owner")}><span className="break-all">{row.ownerName || row.ownerEmail || "—"}</span></td>
                      <td className={`${tdClass} ${rightCell}`} data-label={t("businesses.members")}>{t("businesses.membersValue", { admins: row.admins, sellers: row.sellers })}</td>
                      <td className={`${tdClass} ${rightCell}`} data-label={t("businesses.actions")}>{formatNumber(row.actions)}</td>
                      <td className={`${tdClass} ${rightCell}`} data-label={t("businesses.memberCredits")}>{formatNumber(row.memberCredits)}</td>
                      <td className={`${tdClass} ${rightCell}`} data-label={t("businesses.ownerCredits")}>{formatNumber(row.ownerCredits)}</td>
                      <td className={`${tdClass} whitespace-nowrap`} data-label={t("businesses.lastActivity")}>{row.lastActivity ? formatDateTime(row.lastActivity) : <span className={mutedText}>{t("ranking.neverActive")}</span>}</td>
                      <td className={tdClass} data-label={common("actions")}>
                        <button className={`${ghostButton} ${smallButton}`} type="button" onClick={() => setBusinessId(row.businessId)} aria-label={`${t("businesses.viewActivity")}: ${row.name}`}>{t("businesses.viewActivity")}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.businesses.length === 0 && <p className={stateBox}>{t("businesses.empty")}</p>}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
