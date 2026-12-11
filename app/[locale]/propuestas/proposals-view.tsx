"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { isForActiveBusiness, syncActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, Bot, CircleCheck, Loader2, Lock, Mail, Save, Send } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { Link, useRouter } from "@/i18n/navigation";
import { trackFirstOutreach } from "@/lib/client/meta-pixel-session";
import type { Proposal, ProposalFeedItem, ProposalFeedPage, SalesCampaign } from "@/lib/workspace/types";
import {
  CARD, EmptyState, ErrorBanner, FilterChip, FOCUS, LoadingState, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage,
} from "@/app/workspace/workspace-ui";
import { ProposalsSubsidebar, StatusChip } from "./proposals-subsidebar";
import { BoxFilters, BoxTabs } from "./box-parts";
import { AuthorLine } from "./author-line";
import type { ChannelFilter } from "@/lib/message-boxes";

type Draft = { subject: string; body: string };
type Notice = { id: string; kind: "ok" | "error"; message: string; integrations?: boolean };

/** Respuestas sin `items` (versión vieja de la API): el feed se arma en el cliente en el orden del servidor (ya viene más nuevo primero). */
function itemsFromProposals(proposals: Proposal[]): ProposalFeedItem[] {
  return proposals.map((item): ProposalFeedItem => ({
    key: `proposal:${item.id}`, kind: "proposal", source: item.source === "leadtita" ? "leadtita" : "proposal", id: item.id, channel: item.channel,
    leadName: item.leadName, to: item.to, subject: item.subject, body: item.body, status: item.status, error: item.error,
    sendAt: "", sentAt: item.sentAt, date: item.created,
  }));
}

const SEARCH_DEBOUNCE_MS = 300;

export function ProposalsView() {
  const t = useTranslations("Workspace.proposals");
  const w = useTranslations("Workspace");
  const mb = useTranslations("MessageBoxes");
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const params = useSearchParams();
  const campaignId = params.get("campaign") ?? "";
  // Las propuestas son las del negocio activo (el servidor resuelve cuál); no hay filtro por negocio en la URL.
  const businessId = useActiveBusinessId();
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [feed, setFeed] = useState<ProposalFeedItem[] | null>(null);
  const [campaignName, setCampaignName] = useState("");
  const [error, setError] = useState("");
  const [activeKey, setActiveKey] = useState("");
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  const [query, setQuery] = useState("");
  const [searchQ, setSearchQ] = useState("");
  // Dueño y admin: Todos (default del servidor) / Personal. `scope` null = lo que decida el servidor; `canToggle` y `appliedScope` vienen de la respuesta.
  const [scope, setScope] = useState<"all" | "mine" | null>(null);
  const [appliedScope, setAppliedScope] = useState<"all" | "mine">("all");
  const [canToggle, setCanToggle] = useState(false);
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [totalItems, setTotalItems] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestRef = useRef(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  // Cambiar de negocio descarta feed, borradores, búsqueda y avisos del anterior; ?campaign= (de otro negocio) se cierra abajo.
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setProposals(null);
    setFeed(null);
    setCampaignName("");
    setError("");
    setActiveKey("");
    setMobileView("list");
    setQuery("");
    setSearchQ("");
    setScope(null);
    setAppliedScope("all");
    setCanToggle(false);
    setChannel("all");
    setTotalItems(null);
    setNextCursor(null);
    setLoadingMore(false);
    setDrafts({});
    setBusy("");
    setNotice(null);
  }
  const previousBusiness = useRef(businessId);
  useEffect(() => {
    const previous = previousBusiness.current;
    previousBusiness.current = businessId;
    // "" -> id es el negocio que termina de resolverse al cargar: no cierra un ?campaign= abierto por enlace.
    if (previous && previous !== businessId && params.get("campaign")) router.replace("/propuestas");
  }, [businessId, params, router]);

  const feedUrl = useCallback((cursor?: string) => {
    const search = new URLSearchParams();
    if (campaignId) search.set("campaign", campaignId);
    if (searchQ) search.set("q", searchQ);
    if (scope) search.set("scope", scope);
    if (channel !== "all") search.set("channel", channel === "email" ? "gmail" : channel);
    if (cursor) search.set("cursor", cursor);
    return `/api/proposals${search.size ? `?${search}` : ""}`;
  }, [campaignId, channel, scope, searchQ]);

  // Primera página (al entrar, al cambiar el filtro o la búsqueda). Las respuestas viejas se descartan.
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setError("");
    setProposals(null);
    setFeed(null);
    setNextCursor(null);
    setLoadingMore(false);
    // El nombre de la campaña solo hace falta con filtro; va en paralelo.
    const [result, campaigns] = await Promise.all([
      requestJson<Partial<ProposalFeedPage>>(feedUrl()),
      campaignId ? requestJson<{ campaigns: SalesCampaign[] }>("/api/sales-campaigns") : Promise.resolve(null),
    ]);
    if (request !== requestRef.current) return;
    if (result.ok && !isForActiveBusiness(businessId, result.data.businessId)) {
      // Otro negocio activo que el de la caché (el reclamo de /explorar lo cambia en el servidor): se refresca la caché y el cambio de id recarga.
      // Si no se pudo alinear y esta sigue siendo la última petición, error con reintento en vez de cargar para siempre.
      if (!(await syncActiveBusiness(String(result.data.businessId))) && request === requestRef.current) setError(t("errLoad"));
      return;
    }
    if (campaigns?.ok) setCampaignName(campaigns.data.campaigns?.find((item) => item.id === campaignId)?.name ?? "");
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setError(errorMessage(result.error, result.status, t("errLoad")));
    }
    const list = result.data.proposals ?? [];
    const items = Array.isArray(result.data.items) ? result.data.items : itemsFromProposals(list);
    setProposals(list);
    setFeed(items);
    setCanToggle(Boolean(result.data.canToggleScope));
    setAppliedScope(result.data.scope === "mine" ? "mine" : "all");
    setTotalItems(typeof result.data.totalItems === "number" ? result.data.totalItems : null);
    setNextCursor(result.data.nextCursor ?? null);
    setActiveKey((current) => (items.some((item) => item.key === current) ? current : items[0]?.key ?? ""));
  }, [businessId, campaignId, errorMessage, feedUrl, router, t]);

  // Página siguiente: se suma al final (sin repetir ítems ni propuestas).
  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    const result = await requestJson<Partial<ProposalFeedPage>>(feedUrl(nextCursor));
    if (request !== requestRef.current || (result.ok && !isForActiveBusiness(businessId, result.data.businessId))) return;
    setLoadingMore(false);
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setError(errorMessage(result.error, result.status, t("errLoad")));
    }
    const more = result.data.items ?? [];
    const moreProposals = result.data.proposals ?? [];
    setFeed((current) => {
      const keys = new Set((current ?? []).map((item) => item.key));
      return [...(current ?? []), ...more.filter((item) => !keys.has(item.key))];
    });
    setProposals((current) => {
      const ids = new Set((current ?? []).map((item) => item.id));
      return [...(current ?? []), ...moreProposals.filter((item) => !ids.has(item.id))];
    });
    setNextCursor(result.data.nextCursor ?? null);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // La búsqueda corre en el servidor: encuentra también lo que todavía no se cargó.
  useEffect(() => {
    const next = query.trim();
    if (next === searchQ) return;
    const timer = window.setTimeout(() => setSearchQ(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, searchQ]);

  const proposalById = useMemo(() => new Map((proposals ?? []).map((item) => [item.id, item])), [proposals]);

  // Las propuestas editables reflejan el estado local (guardado/envío) sobre el feed del servidor.
  const items = useMemo(() => feed?.map((item) => {
    if (item.kind !== "proposal") return item;
    const live = proposalById.get(item.id);
    return live ? { ...item, leadName: live.leadName, to: live.to, subject: live.subject, body: live.body, status: live.status, error: live.error, sentAt: live.sentAt } : item;
  }) ?? null, [feed, proposalById]);

  const activeItem = items?.find((item) => item.key === activeKey) ?? null;
  const active = activeItem?.kind === "proposal" ? proposalById.get(activeItem.id) ?? null : null;
  const scheduled = activeItem?.kind === "scheduled" ? activeItem : null;
  const draft = active ? drafts[active.id] : undefined;
  const subject = draft?.subject ?? active?.subject ?? "";
  const body = draft?.body ?? active?.body ?? "";
  const dirty = Boolean(active && draft && (draft.subject !== active.subject || draft.body !== active.body));
  const readOnly = active?.status === "sent";

  function select(item: ProposalFeedItem) {
    setActiveKey(item.key);
    setNotice(null);
    setMobileView("detail");
    // En móvil el detalle reemplaza a la lista: el foco va al título del detalle.
    requestAnimationFrame(() => { if (backRef.current?.offsetParent) headingRef.current?.focus(); });
  }

  function backToList() {
    setMobileView("list");
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`button[data-key="${CSS.escape(activeKey)}"]`)?.focus());
  }

  function replaceProposal(next: Proposal) {
    setProposals((current) => current?.map((item) => (item.id === next.id ? next : item)) ?? current);
    setDrafts((current) => {
      const { [next.id]: _removed, ...rest } = current;
      void _removed;
      return rest;
    });
  }

  function edit(field: keyof Draft, value: string) {
    if (!active || readOnly) return;
    setNotice(null);
    setDrafts((current) => ({ ...current, [active.id]: { subject, body, [field]: value } }));
  }

  function failure(id: string, code: string, status: number) {
    if (status === 401) return router.replace("/");
    setNotice({ id, kind: "error", message: errorMessage(code, status), integrations: code === "needs_whatsapp" || code === "needs_gmail" });
  }

  async function patch(proposal: Proposal) {
    const result = await requestJson<{ proposal: Proposal }>(`/api/proposals/${encodeURIComponent(proposal.id)}`, {
      method: "PATCH",
      body: JSON.stringify(proposal.channel === "gmail" ? { subject, body } : { body }),
    });
    if (!result.ok) {
      failure(proposal.id, result.error, result.status);
      return null;
    }
    replaceProposal(result.data.proposal);
    return result.data.proposal;
  }

  async function save() {
    if (!active || !dirty) return;
    setBusy("save");
    setNotice(null);
    const saved = await patch(active);
    setBusy("");
    if (saved) setNotice({ id: saved.id, kind: "ok", message: t("saved") });
  }

  async function send() {
    if (!active || readOnly) return;
    setBusy("send");
    setNotice(null);
    // Lo que se ve es lo que se envía: primero se guardan los cambios pendientes.
    if (dirty && !(await patch(active))) return setBusy("");
    const result = await requestJson<{ proposal: Proposal }>(`/api/proposals/${encodeURIComponent(active.id)}/send`, { method: "POST" });
    setBusy("");
    if (!result.ok) {
      failure(active.id, result.error, result.status);
      if (result.error === "already_sent") void load();
      return;
    }
    replaceProposal(result.data.proposal);
    void trackFirstOutreach(); // Meta Pixel: the server confirmed the send (WhatsApp or Gmail)
    setNotice({ id: active.id, kind: "ok", message: t("sentOk") });
  }

  function displayDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  }

  const filtered = Boolean(campaignId);
  const showAuthor = canToggle && appliedScope === "all";
  const activeNotice = notice && active && notice.id === active.id ? notice : null;
  // Con búsqueda activa la lista sigue visible aunque no haya resultados (muestra "sin coincidencias").
  const hasItems = Boolean(items?.length) || Boolean(items && searchQ);
  // Móvil (<901px): lista o detalle, nunca ambos. Sin ítems (carga, error, vacío) se ve el panel de estado.
  const showDetailMobile = mobileView === "detail" || !hasItems;

  const backButton = (
    <button
      ref={backRef}
      type="button"
      onClick={backToList}
      className={`mb-4 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-(color:--ash-800) hover:bg-(--ash-150) min-[901px]:hidden ${FOCUS}`}
    >
      <ArrowLeft size={16} aria-hidden="true" />{t("back")}
    </button>
  );

  const recipient = (item: { channel: Proposal["channel"]; to: string }) => (
    <div className="flex items-center gap-3">
      <dt className="w-16 shrink-0 text-(color:--muted)">{t("to")}</dt>
      <dd className="flex min-w-0 items-center gap-1.5 truncate">
        {item.channel === "whatsapp" ? <FaWhatsapp aria-hidden="true" className="shrink-0 text-(color:--ash-700)" /> : <Mail size={14} aria-hidden="true" className="shrink-0 text-(color:--ash-700)" />}
        <span className="sr-only">{t(`channel.${item.channel}`)}:</span><span className="truncate">{item.to}</span>
      </dd>
    </div>
  );

  return (
    <section aria-labelledby="proposals-title" className="min-[901px]:flex min-[901px]:items-start">
      <ProposalsSubsidebar
        items={items}
        total={totalItems ?? items?.length ?? 0}
        hasMore={Boolean(nextCursor)}
        loadingMore={loadingMore}
        onLoadMore={() => void loadMore()}
        activeKey={activeKey}
        unsaved={(item) => item.kind === "proposal" && Boolean(drafts[item.id])}
        query={query}
        onQuery={setQuery}
        onSelect={select}
        title={mb("outbox.title")}
        tabs={<BoxTabs active="proposals" />}
        showAuthor={showAuthor}
        filters={<BoxFilters account="all" accountOptions={[]} onAccount={() => undefined} channel={channel} onChannel={setChannel} scope={canToggle ? { value: scope ?? appliedScope, onChange: setScope } : null} />}
        filterChip={filtered ? <FilterChip label={campaignName ? t("filteredBy", { name: campaignName }) : t("filteredGeneric")} clearHref="/propuestas" /> : null}
        className={showDetailMobile && hasItems ? "max-[900px]:hidden" : ""}
      />

      <div className={`min-w-0 flex-1 px-4 pt-6 pb-16 sm:px-6 lg:px-10 min-[901px]:pt-8 ${showDetailMobile ? "" : "max-[900px]:hidden"}`}>
        {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
        {!items && !error ? <LoadingState label={t("loading")} /> : null}
        {items && items.length === 0 && !searchQ ? (
          filtered
            ? <EmptyState Icon={Send} title={t("emptyFilteredTitle")} text={t("emptyFilteredText")} cta={{ href: "/propuestas", label: t("title") }} />
            : (
              // Sin propuestas: el flujo completo arranca en Leadtita.
              <div className={`${CARD} flex flex-col items-center py-10 text-center`}>
                <span className="mb-3 grid size-11 place-items-center rounded-full bg-(--lime) text-(color:--ink)" aria-hidden="true"><Send size={20} /></span>
                <h2 className="text-lg font-bold tracking-tight">{t("emptyTitle")}</h2>
                <Link href="/leadtita" className={`${PRIMARY_BUTTON} mt-5`}>{t("emptyCta")}<ArrowRight size={16} aria-hidden="true" /></Link>
              </div>
            )
        ) : null}

        {hasItems && active ? (
          <div className="mx-auto max-w-3xl">
            {backButton}
            <div className="flex min-w-0 flex-col rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <h2 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight focus:outline-none">{active.leadName || active.to}</h2>
                {activeItem?.source === "leadtita" ? <span className="rounded-full border border-(color:--lime-dark) px-2 py-0.5 text-[11px] font-medium text-(color:--ash-800)">{t("source.leadtita")}</span> : null}
                <StatusChip kind="proposal" status={active.status} />
              </div>
              {active.status === "sent" && active.sentAt ? <p className="mt-1 text-xs text-(color:--muted)">{t("sentAt", { date: displayDate(active.sentAt) })}</p> : null}
              {active.status === "failed" && active.error ? <p className="mt-1 text-xs text-[#8a1c12]">{t("lastError", { message: errorMessage(active.error, 0) })}</p> : null}

              <dl className="mt-4 space-y-2 border-b border-(color:--line) pb-4 text-sm">
                {showAuthor ? <AuthorLine author={activeItem?.author} /> : null}
                {recipient(active)}
                {active.channel === "gmail" ? (
                  <div className="flex items-center gap-3">
                    <dt className="w-16 shrink-0 text-(color:--muted)"><label htmlFor="proposal-subject">{t("subject")}</label></dt>
                    <dd className="min-w-0 flex-1">
                      <input
                        id="proposal-subject"
                        value={subject}
                        readOnly={readOnly}
                        onChange={(event) => edit("subject", event.target.value)}
                        className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 font-medium hover:border-(color:--line) focus-visible:border-(color:--line) focus-visible:outline-2 focus-visible:outline-(color:--ink) read-only:hover:border-transparent"
                      />
                    </dd>
                  </div>
                ) : null}
              </dl>

              <label htmlFor="proposal-body" className="sr-only">{t("body")}</label>
              <textarea
                id="proposal-body"
                value={body}
                readOnly={readOnly}
                aria-describedby={readOnly ? "proposal-readonly" : undefined}
                onChange={(event) => edit("body", event.target.value)}
                rows={12}
                className="mt-4 min-h-64 w-full flex-1 resize-y rounded-lg border border-(color:--line) bg-(--ash-50) p-4 text-sm leading-relaxed whitespace-pre-wrap text-(color:--ash-900) focus-visible:outline-2 focus-visible:outline-(color:--ink) read-only:cursor-default read-only:text-(color:--ash-700)"
              />

              {activeNotice?.kind === "error" ? (
                <div className="mt-4">
                  <ErrorBanner message={activeNotice.message}>
                    {activeNotice.integrations ? <Link href="/integraciones" className={`rounded-md px-2 py-1 font-semibold underline underline-offset-2 ${FOCUS}`}>{w("goIntegrations")}</Link> : null}
                  </ErrorBanner>
                </div>
              ) : null}
              {activeNotice?.kind === "ok" ? (
                <p role="status" className="mt-4 flex items-center gap-2 text-sm font-medium"><CircleCheck size={16} aria-hidden="true" className="text-(color:--lime-dark)" />{activeNotice.message}</p>
              ) : null}

              {readOnly ? (
                <p id="proposal-readonly" className="mt-4 flex items-center gap-2 text-sm text-(color:--muted)"><Lock size={15} aria-hidden="true" />{t("readOnly")}</p>
              ) : (
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <button type="button" className={SECONDARY_BUTTON} disabled={!dirty || Boolean(busy)} aria-busy={busy === "save"} onClick={() => void save()}>
                    {busy === "save" ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                    {busy === "save" ? t("saving") : t("save")}
                  </button>
                  <button type="button" className={PRIMARY_BUTTON} disabled={Boolean(busy) || !body.trim()} aria-busy={busy === "send"} onClick={() => void send()}>
                    {busy === "send" ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                    {busy === "send" ? t("sending") : t("send")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {hasItems && scheduled ? (
          <div className="mx-auto max-w-3xl">
            {backButton}
            <div className="flex min-w-0 flex-col rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <h2 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight focus:outline-none">{scheduled.leadName || scheduled.to}</h2>
                <StatusChip kind="scheduled" status={scheduled.status} />
              </div>
              {scheduled.sentAt
                ? <p className="mt-1 text-xs text-(color:--muted)">{t("leadtitaSentAt", { date: displayDate(scheduled.sentAt) })}</p>
                : scheduled.sendAt ? <p className="mt-1 text-xs text-(color:--muted)">{t("scheduledFor", { date: displayDate(scheduled.sendAt) })}</p> : null}
              {scheduled.status === "failed" && scheduled.error ? <p className="mt-1 text-xs text-[#8a1c12]">{t("lastError", { message: errorMessage(scheduled.error, 0) })}</p> : null}

              <dl className="mt-4 space-y-2 border-b border-(color:--line) pb-4 text-sm">
                {showAuthor ? <AuthorLine author={scheduled.author} /> : null}
                {recipient(scheduled)}
                {scheduled.channel === "gmail" && scheduled.subject ? (
                  <div className="flex items-center gap-3">
                    <dt className="w-16 shrink-0 text-(color:--muted)">{t("subject")}</dt>
                    <dd className="min-w-0 flex-1 truncate px-2 py-1 font-medium">{scheduled.subject}</dd>
                  </div>
                ) : null}
              </dl>

              <label htmlFor="scheduled-body" className="sr-only">{t("body")}</label>
              <textarea
                id="scheduled-body"
                value={scheduled.body}
                readOnly
                aria-describedby="scheduled-note"
                rows={12}
                className="mt-4 min-h-64 w-full flex-1 cursor-default resize-y rounded-lg border border-(color:--line) bg-(--ash-50) p-4 text-sm leading-relaxed whitespace-pre-wrap text-(color:--ash-700) focus-visible:outline-2 focus-visible:outline-(color:--ink)"
              />

              <p id="scheduled-note" className="mt-4 flex items-start gap-2 text-sm text-(color:--muted)">
                <Bot size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  {t.rich("leadtitaNote", {
                    link: (chunks) => <Link href="/leadtita" className={`rounded-sm font-semibold text-(color:--ink) underline underline-offset-2 ${FOCUS}`}>{chunks}</Link>,
                  })}
                </span>
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
