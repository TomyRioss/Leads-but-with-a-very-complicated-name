"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Activity, ChartColumn, ShieldOff, Users } from "lucide-react";
import { ACTIVE_BUSINESS_EVENT } from "@/app/active-business";
import { useRouter } from "@/i18n/navigation";
import { EmptyState, ErrorBanner, LoadingState, PageHeader, FOCUS, requestJson } from "@/app/workspace/workspace-ui";
import { ActivityPanel } from "./activity-panel";
import { ChannelsPanel } from "./channels-panel";
import { InviteForm, InvitesList } from "./invite-panel";
import { MembersList } from "./members-list";
import { MetricsPanel } from "./metrics-panel";
import { SendLimitsPanel } from "./send-limits-panel";
import { useTeamError } from "./team-ui";
import type { SellerChannels, TeamInvite, TeamMember, TeamPayload } from "./teams-types";

type Tab = "members" | "activity" | "metrics";
const TABS = ["members", "activity", "metrics"] as const;
const TAB_ICON = { members: Users, activity: Activity, metrics: ChartColumn } as const;

/** Shell estático: la sesión y los datos (/api/teams) se piden en el cliente. 403 = sin permiso, sin mostrar datos. */
export function TeamsView() {
  const t = useTranslations("Teams");
  const errorMessage = useTeamError();
  const router = useRouter();
  const [data, setData] = useState<TeamPayload | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [tab, setTab] = useState<Tab>("members");
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ members: null, activity: null, metrics: null });

  const load = useCallback(async () => {
    setError("");
    const result = await requestJson<TeamPayload>("/api/teams");
    if (result.ok) { setData(result.data); setStatus("ready"); return; }
    if (result.status === 401) { router.replace("/"); return; }
    setData(null);
    if (result.status === 403 || result.error === "forbidden") { setStatus("forbidden"); return; }
    setError(errorMessage(result.error, result.status) || t("errLoad"));
    setStatus("error");
  }, [errorMessage, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    // Otro negocio activo = otro equipo.
    const onChange = () => { setStatus("loading"); void load(); };
    window.addEventListener(ACTIVE_BUSINESS_EVENT, onChange);
    return () => { window.clearTimeout(timer); window.removeEventListener(ACTIVE_BUSINESS_EVENT, onChange); };
  }, [load]);

  const update = (apply: (current: TeamPayload) => TeamPayload) => setData((current) => (current ? apply(current) : current));
  const changed = (member: TeamMember) => update((current) => ({ ...current, members: current.members.map((item) => (item.id === member.id ? member : item)) }));
  const removed = (id: string) => update((current) => ({ ...current, members: current.members.filter((item) => item.id !== id) }));
  const created = (invite: TeamInvite) => { setActionError(""); update((current) => ({ ...current, invites: [invite, ...current.invites.filter((item) => item.id !== invite.id)] })); };
  const channelsChanged = (sellerChannels: SellerChannels) => update((current) => ({ ...current, sellerChannels }));
  const revoked = (id: string) => update((current) => ({ ...current, invites: current.invites.filter((item) => item.id !== id) }));

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  if (status === "forbidden") {
    return (
      <section aria-labelledby="teams-title">
        <PageHeader id="teams-title" title={t("title")} intro="" />
        <EmptyState Icon={ShieldOff} title={t("forbiddenTitle")} text={t("forbiddenText")} />
      </section>
    );
  }

  const members = data?.members ?? [];
  return (
    <section aria-labelledby="teams-title">
      <PageHeader id="teams-title" title={t("title")} intro={data ? t("intro", { business: data.business.name }) : ""} count={data ? t("count", { count: members.length }) : undefined} />
      {status === "error" ? <ErrorBanner message={error || t("errLoad")} onRetry={() => { setStatus("loading"); void load(); }} /> : null}
      {actionError ? <ErrorBanner message={actionError} /> : null}
      {status === "loading" ? <LoadingState label={t("loading")} /> : null}
      {status === "ready" && data ? (
        <>
          <div role="tablist" aria-label={t("tabs.label")} className="mb-5 inline-flex rounded-xl border border-(color:--line) bg-(--ash-50) p-1">
            {TABS.map((id) => {
              const Icon = TAB_ICON[id];
              return (
                <button key={id} ref={(node) => { tabRefs.current[id] = node; }} type="button" role="tab" id={`teams-tab-${id}`} aria-selected={tab === id} aria-controls={`teams-panel-${id}`} tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)} onKeyDown={onTabKey}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${FOCUS} ${tab === id ? "bg-(--paper) text-(color:--ink) shadow-[0_1px_2px_rgb(23_25_24/0.12)]" : "text-(color:--muted) hover:text-(color:--ink)"}`}>
                  <Icon size={16} aria-hidden="true" />{t(`tabs.${id}`)}
                </button>
              );
            })}
          </div>
          <div role="tabpanel" id="teams-panel-members" aria-labelledby="teams-tab-members" hidden={tab !== "members"} className="grid grid-cols-[minmax(0,1fr)] gap-5">
            <MembersList members={members} viewerRole={data.role} actorId={data.actorId ?? ""} onChanged={changed} onRemoved={removed} onError={setActionError} />
            <ChannelsPanel value={data.sellerChannels ?? { gmail: false, whatsapp: false }} onChange={channelsChanged} onError={setActionError} />
            {data.role === "owner" ? <SendLimitsPanel onError={setActionError} /> : null}
            <InviteForm viewerRole={data.role} onCreated={created} onError={setActionError} />
            <InvitesList invites={data.invites} onRevoked={revoked} onError={setActionError} />
          </div>
          <div role="tabpanel" id="teams-panel-activity" aria-labelledby="teams-tab-activity" hidden={tab !== "activity"}>
            {tab === "activity" ? <ActivityPanel members={members} viewerRole={data.role} /> : null}
          </div>
          <div role="tabpanel" id="teams-panel-metrics" aria-labelledby="teams-tab-metrics" hidden={tab !== "metrics"}>
            {tab === "metrics" ? <MetricsPanel members={members.filter((member) => member.active)} /> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
