"use client";

import { Fragment, useId, useState, type ComponentType, type ReactNode } from "react";
import { preconnect } from "react-dom";
import { useTranslations } from "next-intl";
import {
  ArrowRight, Briefcase, Building, Building2, Check, ExternalLink, Gift, GraduationCap, Handshake, HeartPulse, Loader2, Lock, Mail, MapPin, MessagesSquare, Search,
  Send, ShoppingCart, Sparkles, Store, Utensils, Wrench, X, type LucideProps,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { LeadsTable } from "./leads-table";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import "@/app/[locale]/lead-suite/chat-panel.css";
import { DIALOG, useModalDialog } from "@/app/ui/use-modal-dialog";
import { FREE_LIMITS } from "@/lib/plans";
import { TRIAL_DAYS } from "@/lib/trial";
import {
  EXPLORE_LEAD_COUNT, splitCompetitors, type ExploreCampaign, type ExploreCompetitor, type ExploreCompetitors, type ExploreLead, type ExploreProduct, type ExploreProposal,
} from "@/lib/explore/types";

const CARD = "rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-7";
const LABEL = "text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ink)";

const CAMPAIGN_ICONS: Record<ExploreCampaign["icon"], ComponentType<LucideProps>> = {
  store: Store,
  utensils: Utensils,
  graduation: GraduationCap,
  "map-pin": MapPin,
  briefcase: Briefcase,
  "heart-pulse": HeartPulse,
  wrench: Wrench,
  building: Building,
  "shopping-cart": ShoppingCart,
  sparkles: Sparkles,
};

function cleanDomain(value: string) {
  return value.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");
}

/** plain: sin borde, fondo ni padding (logo completo, p. ej. en la barra lateral). */
export function Favicon({ domain, size = 40, plain = false }: { domain: string; size?: number; plain?: boolean }) {
  preconnect("https://t1.gstatic.com");
  const [failed, setFailed] = useState(false);
  const host = cleanDomain(domain);
  if (!host || failed) {
    return (
      <span className="grid shrink-0 place-items-center rounded-lg bg-(--ash-150) text-(color:--ash-700)" style={{ width: size, height: size }} aria-hidden="true">
        <Building2 size={Math.round(size * 0.5)} />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- favicon externo chico; next/image exigiría allowlist del host.
    <img
      // Directo a gstatic: google.com/s2/favicons redirige acá y suma un salto (~0.4 s).
      src={`https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${host}`)}&size=64`}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
      className={plain ? "shrink-0 rounded-md object-contain" : "shrink-0 rounded-lg border border-(color:--line) bg-(--ash-50) object-contain p-1"}
    />
  );
}

/** Convierte **negritas** en <strong> sin HTML crudo. */
function RichPitch({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return <>{parts.map((part, index) => (index % 2 ? <strong key={index} className="font-semibold text-(color:--ink)">{part}</strong> : <Fragment key={index}>{part}</Fragment>))}</>;
}

export function ResearchStep({ product, live = false }: { product: ExploreProduct; live?: boolean }) {
  const t = useTranslations("Explore");
  return (
    <section className={CARD} aria-labelledby="explore-product-name">
      <div className="flex flex-wrap items-center gap-4">
        <Favicon domain={product.domain} size={48} />
        <div className="min-w-0 flex-1 basis-40">
          <h2 id="explore-product-name" className="text-lg font-semibold tracking-tight break-words">{product.name}</h2>
          {product.domain ? <p className="truncate text-sm text-(color:--muted)">{cleanDomain(product.domain)}</p> : null}
        </div>
        {live ? null : <span className="inline-flex items-center gap-1 rounded-full bg-(--lime) px-2.5 py-1 text-xs font-semibold text-(color:--ink)"><Check size={13} aria-hidden="true" />{t("found")}</span>}
      </div>
      <p className="mt-5 max-w-3xl text-[15px] leading-relaxed text-(color:--ash-800)">{product.summary}</p>
      {live && !product.location ? null : (
        <p className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1 text-xs text-(color:--ash-700)">
          <MapPin size={13} aria-hidden="true" />{t("location")}: {product.location || t("noLocation")}
        </p>
      )}
    </section>
  );
}

export function CompetitorsStep({ data }: { data: ExploreCompetitors }) {
  const t = useTranslations("Explore");
  const groups = splitCompetitors(data.competitors);
  return (
    <section className={`${CARD} space-y-8`} aria-label={t("titles.competitors")}>
      <div>
        <h2 className={LABEL}>{t("product")}</h2>
        <p className="mt-2 text-lg font-semibold tracking-tight">{data.headline}</p>
        <ul className="mt-3 space-y-2">
          {data.valueProps.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm text-(color:--ash-800)">
              <Check size={16} className="mt-0.5 shrink-0 text-(color:--lime-dark)" aria-hidden="true" />{item}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className={LABEL}>{t("buyerSearches")}</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {data.buyerSearches.map((item) => (
            <li key={item} className="inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1.5 text-xs text-(color:--ash-800)">
              <Search size={13} className="text-(color:--muted)" aria-hidden="true" />{item}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="flex items-center gap-2">
          <h2 className={LABEL}>{t("competitorsLabel")}</h2>
          <span className="rounded-full bg-(--ash-150) px-2 py-0.5 text-[11px] font-semibold text-(color:--ash-700)">{t("competitorsFound", { count: data.competitors.length })}</span>
        </div>
        {groups.scoped ? (
          <>
            <CompetitorGroup title={t("competitorsLocal")} items={groups.local} />
            <CompetitorGroup title={t("competitorsInternational")} items={groups.international} />
          </>
        ) : <CompetitorList items={data.competitors} />}
      </div>
      {data.differentiators?.length ? (
        <div>
          <h2 className={LABEL}>{t("differentiators")}</h2>
          <ul className="mt-3 space-y-2">
            {data.differentiators.map((item) => (
              <li key={item} className="flex items-start gap-2 text-sm text-(color:--ash-800)">
                <Check size={16} className="mt-0.5 shrink-0 text-(color:--lime-dark)" aria-hidden="true" />{item}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Solo hosts simples: el dominio viene de datos guardados y se usa en un href. */
const SAFE_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

function CompetitorDialog({ item, onClose }: { item: ExploreCompetitor; onClose: () => void }) {
  const t = useTranslations("Explore");
  const titleId = useId();
  const dialogRef = useModalDialog(onClose);
  const host = cleanDomain(item.domain);
  const close = () => dialogRef.current?.close();
  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={DIALOG} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="grid grid-cols-1 gap-4 p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <Favicon domain={item.domain} size={40} />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-xl font-semibold tracking-tight">{item.name}</h2>
            {host ? <p className="truncate text-xs text-(color:--muted)">{host}</p> : null}
          </div>
          <button type="button" aria-label={t("competitorClose")} onClick={close} className={`grid size-10 shrink-0 place-items-center rounded-lg text-(color:--muted) hover:bg-(--ash-100) hover:text-(color:--ink) ${FOCUS}`}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {host && SAFE_HOST.test(host) ? (
          <a href={`https://${host}`} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-(color:--line) bg-(--paper) px-4 text-sm font-semibold text-(color:--ink) hover:bg-(--ash-50) ${FOCUS}`}>
            {t("competitorVisit")}<ExternalLink size={15} aria-hidden="true" />
          </a>
        ) : null}
        {item.summary ? (
          <div>
            <h3 className={LABEL}>{t("competitorSummary")}</h3>
            <p className="mt-2 text-sm text-(color:--ash-800)">{item.summary}</p>
          </div>
        ) : null}
        {item.differentiators?.length ? (
          <div>
            <h3 className={LABEL}>{t("competitorDifferentiators")}</h3>
            <ul className="mt-2 space-y-2">
              {item.differentiators.map((text) => (
                <li key={text} className="flex items-start gap-2 text-sm text-(color:--ash-800)">
                  <Check size={16} className="mt-0.5 shrink-0 text-(color:--lime-dark)" aria-hidden="true" />{text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

/** Tarjeta de competidor: botón que abre un modal con la web, qué hace y cómo se diferencia el producto (datos viejos: solo el link). */
export function CompetitorCard({ item }: { item: ExploreCompetitor }) {
  const t = useTranslations("Explore");
  const [open, setOpen] = useState(false);
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t("competitorOpen", { name: item.name })}
        onClick={() => setOpen(true)}
        className={`flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-(color:--line) bg-(--ash-50) p-3 text-left hover:border-(--ash-300) hover:bg-(--ash-100) ${FOCUS}`}
      >
        <Favicon domain={item.domain} size={32} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{item.name}</span>
          {item.domain ? <span className="block truncate text-xs text-(color:--muted)">{cleanDomain(item.domain)}</span> : null}
        </span>
      </button>
      {open ? <CompetitorDialog item={item} onClose={() => setOpen(false)} /> : null}
    </li>
  );
}

export function CompetitorList({ items }: { items: readonly ExploreCompetitor[] }) {
  return (
    <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(12rem,100%),1fr))] gap-3">
      {items.map((item) => <CompetitorCard key={item.domain || item.name} item={item} />)}
    </ul>
  );
}

/** Subtítulo + tarjetas de un alcance; sin competidores no se muestra. */
export function CompetitorGroup({ title, items }: { title: string; items: readonly ExploreCompetitor[] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} className="mt-4">
      <h3 className="text-xs font-semibold text-(color:--ash-700)">{title}</h3>
      <CompetitorList items={items} />
    </section>
  );
}

/** extra: contenido no interactivo al pie de cada tarjeta (p. ej. cantidad de leads en /campanas). */
export function CampaignsStep({ campaigns, selectedId, onSelect, extra }: { campaigns: ExploreCampaign[]; selectedId: string; onSelect: (id: string) => void; extra?: (campaign: ExploreCampaign) => ReactNode }) {
  const t = useTranslations("Explore");
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-4">
      {campaigns.map((campaign) => {
        const Icon = CAMPAIGN_ICONS[campaign.icon] ?? Sparkles;
        const selected = campaign.id === selectedId;
        const fit = Math.max(0, Math.min(100, Math.round(campaign.fit)));
        return (
          <li key={campaign.id}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(campaign.id)}
              className={`flex h-full w-full flex-col rounded-xl bg-(--paper) p-5 text-left transition-colors ${FOCUS} ${selected ? "border-2 border-(color:--ink)" : "border-2 border-(color:--line) hover:border-(color:--ash-400)"}`}
            >
              <span className="flex items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-(--ash-150) text-(color:--ink)" aria-hidden="true"><Icon size={19} /></span>
                <span className="min-w-0 flex-1 truncate text-base font-semibold">{campaign.name}</span>
                {selected ? <span className="rounded-full bg-(--lime) px-2 py-0.5 text-[11px] font-semibold">{t("selected")}</span> : null}
              </span>
              <span className="mt-5 flex items-baseline gap-2">
                <span className="text-3xl font-semibold tracking-tight tabular-nums">{fit}%</span>
                <span className="text-xs text-(color:--muted)">{t("fitLabel")}</span>
              </span>
              <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-(--ash-150)" aria-hidden="true">
                <span className="block h-full rounded-full bg-(--lime-dark)" style={{ width: `${fit}%` }} />
              </span>
              <span className="mt-4 block text-sm leading-relaxed text-(color:--ash-700)"><RichPitch text={campaign.pitch} /></span>
              <span className="mt-4 block rounded-lg bg-(--ash-50) p-3">
                <span className={`${LABEL} block`}>{t("pain")}</span>
                <span className="mt-1 block text-sm text-(color:--ash-800)">{campaign.pain}</span>
              </span>
              <span className={`${LABEL} mt-4 block`}>{t("criteria")}</span>
              <span className="mt-2 block space-y-1.5">
                {campaign.criteria.map((item) => (
                  <span key={item} className="flex items-start gap-2 text-sm text-(color:--ash-800)">
                    <Check size={15} className="mt-0.5 shrink-0 text-(color:--lime-dark)" aria-hidden="true" />{item}
                  </span>
                ))}
              </span>
              {campaign.examples.length ? (
                <span className="mt-4 flex flex-wrap gap-1.5">
                  {campaign.examples.map((item) => (
                    <span key={item} className="rounded-full border border-(color:--line) px-2.5 py-1 text-xs text-(color:--ash-700)">{item}</span>
                  ))}
                </span>
              ) : null}
              {extra ? extra(campaign) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** locked: visitante sin sesión (datos enmascarados por el servidor); `onUnlock` abre el registro desde los datos ocultos. */
export function LeadsStep({ leads, campaign, loading, locked = false, onUnlock }: { leads: ExploreLead[] | null; campaign: ExploreCampaign | null; loading: boolean; locked?: boolean; onUnlock?: () => void }) {
  const t = useTranslations("Explore");
  const count = leads?.length ?? EXPLORE_LEAD_COUNT;
  const name = campaign?.name ?? "";
  return (
    <section aria-labelledby="explore-leads-title">
      <h2 id="explore-leads-title" className="mb-3 text-sm font-semibold text-(color:--ash-800)">
        {loading ? t("searchLeads", { count: EXPLORE_LEAD_COUNT, campaign: name }) : t("leadsHeader", { count, campaign: name })}
      </h2>
      {loading ? (
        <p role="status" className="mb-3 flex items-center gap-2 text-sm text-(color:--muted)">
          <Loader2 size={16} className="animate-spin text-(color:--ink) motion-reduce:animate-none" aria-hidden="true" />{t("working.leads")}
        </p>
      ) : null}
      <LeadsTable leads={leads} loading={loading} locked={locked} onUnlock={onUnlock} />
    </section>
  );
}

const NEXT_STEPS = [
  { key: "send", Icon: Send },
  { key: "replies", Icon: MessagesSquare },
  { key: "close", Icon: Handshake },
] as const;

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "?";
}

type ProposalsStepProps = {
  proposals: ExploreProposal[];
  leads: ExploreLead[];
  /** Textos editados (id de lead → cuerpo): viven en el shell para mandarlos al reclamar. */
  edits: Record<string, string>;
  onEdit: (leadId: string, body: string) => void;
  onSend: () => void;
  sending: boolean;
  sendError: string;
  /** Sesión del visitante: true sin banner de prueba y "Continuar"; false con banner y "Crear cuenta Gratis"; null mientras carga. */
  signedIn: boolean | null;
};

export function ProposalsStep({ proposals, leads, edits, onEdit, onSend, sending, sendError, signedIn }: ProposalsStepProps) {
  const t = useTranslations("Explore");
  const [activeId, setActiveId] = useState(proposals[0]?.leadId ?? "");
  const sendButton = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-(--lime) px-5 text-sm font-semibold text-(color:--ink) hover:bg-(--lime-dark) disabled:cursor-wait disabled:opacity-70 ${FOCUS}`;
  const spinner = <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />;
  if (!proposals.length) return <p className={`${CARD} text-sm text-(color:--muted)`}>{t("noProposals")}</p>;

  const names = new Map(leads.map((lead) => [lead.id, lead.name]));
  const whatsapp = proposals.filter((item) => item.channel === "whatsapp").length;
  const active = proposals.find((item) => item.leadId === activeId) ?? proposals[0];
  const activeName = names.get(active.leadId) ?? active.to;
  const body = edits[active.leadId] ?? active.body;

  return (
    <section aria-label={t("titles.proposals")} className="@container">
      <ul className="mb-4 flex flex-wrap gap-2 text-xs">
        <li className="inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--paper) px-3 py-1.5 font-medium">
          <FaWhatsapp aria-hidden="true" className="text-(color:--ash-700)" /><Mail size={13} aria-hidden="true" className="text-(color:--ash-700)" />
          {t("proposalsSummary", { whatsapp, gmail: proposals.length - whatsapp })}
        </li>
      </ul>
      <div className={`mb-4 grid gap-3 ${signedIn === false ? "@4xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]" : ""}`}>
        {signedIn === false ? <div className="flex flex-col gap-4 rounded-xl border border-(color:--line) bg-(--paper) p-5 @lg:flex-row @lg:items-center">
          <Gift size={26} aria-hidden="true" className="shrink-0 text-(color:--lime-dark)" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold tracking-tight">{t("trialOffer.title", { days: TRIAL_DAYS })}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5 text-xs text-(color:--ash-700)">
              {[t("trialOffer.plan"), t("trialOffer.whatsapp", { count: FREE_LIMITS.whatsappMonthly }), t("trialOffer.after")].map((item) => (
                <li key={item} className="rounded-md bg-(--ash-100) px-2 py-1">{item}</li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-1.5 @lg:items-end">
            <button type="button" onClick={onSend} disabled={sending} aria-busy={sending || undefined} className={sendButton}>
              {sending ? spinner : null}{sending ? t("sending") : t("trialOffer.cta")}
            </button>
            {sendError ? <p className="max-w-64 text-xs text-(color:--ash-800)">{sendError}</p> : null}
          </div>
        </div> : null}
        <div className="rounded-xl border border-(color:--line) bg-(--paper) p-5">
          <p className={LABEL}>{t("trialOffer.next")}</p>
          <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-3">
            {NEXT_STEPS.map(({ key, Icon }) => (
              <li key={key} className="flex items-center gap-2.5 text-sm leading-tight font-medium">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--ash-100) text-(color:--ink)" aria-hidden="true"><Icon size={16} /></span>
                <span>{t(`trialOffer.steps.${key}`)}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="grid overflow-hidden rounded-xl border border-(color:--line) bg-(--paper) @2xl:grid-cols-[300px_minmax(0,1fr)]">
        <ul aria-label={t("proposalsListAria")} className="max-h-80 overflow-y-auto border-b border-(color:--line) @2xl:max-h-[560px] @2xl:border-r @2xl:border-b-0">
          {proposals.map((item) => {
            const name = names.get(item.leadId) ?? item.to;
            const current = item.leadId === active.leadId;
            return (
              <li key={item.leadId} className="border-b border-(color:--ash-150) last:border-b-0">
                <button
                  type="button"
                  aria-current={current ? "true" : undefined}
                  onClick={() => setActiveId(item.leadId)}
                  className={`flex w-full items-start gap-3 px-4 py-3 text-left -outline-offset-2 focus-visible:outline-2 focus-visible:outline-(color:--ink) ${current ? "bg-(--ash-100)" : "hover:bg-(--ash-50)"}`}
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-(--ash-150) text-xs font-semibold text-(color:--ash-800)" aria-hidden="true">{initials(name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{name}</span>
                    <span className="mt-0.5 block truncate text-xs text-(color:--muted)">
                      <span className="sr-only">{t(`channel.${item.channel}`)}:</span>{item.to}
                    </span>
                  </span>
                  {item.channel === "whatsapp"
                    ? <SiWhatsapp size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#25D366]" />
                    : <SiGmail size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#EA4335]" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex min-w-0 flex-col p-5 sm:p-6">
          <h2 className="text-base font-semibold tracking-tight">{activeName}</h2>
          <dl className="mt-4 space-y-2 border-b border-(color:--line) pb-4 text-sm">
            <div className="flex gap-3">
              <dt className="w-16 shrink-0 text-(color:--muted)">{t("to")}</dt>
              <dd className="flex min-w-0 items-center gap-1.5 truncate">
                {active.channel === "whatsapp" ? <FaWhatsapp aria-hidden="true" className="shrink-0 text-(color:--ash-700)" /> : <Mail size={14} aria-hidden="true" className="shrink-0 text-(color:--ash-700)" />}
                <span className="sr-only">{t(`channel.${active.channel}`)}:</span>{active.to}
              </dd>
            </div>
            {active.channel === "gmail" ? (
              <div className="flex gap-3">
                <dt className="w-16 shrink-0 text-(color:--muted)">{t("subject")}</dt>
                <dd className="min-w-0 font-medium">{active.subject}</dd>
              </div>
            ) : null}
          </dl>
          <label htmlFor="explore-proposal-body" className="sr-only">{t("body")}</label>
          <textarea
            id="explore-proposal-body"
            value={body}
            onChange={(event) => onEdit(active.leadId, event.target.value)}
            rows={12}
            className="mt-4 min-h-64 w-full flex-1 resize-y rounded-lg border border-(color:--line) bg-(--ash-50) p-4 text-sm leading-relaxed whitespace-pre-wrap text-(color:--ash-900) focus-visible:outline-2 focus-visible:outline-(color:--ink)"
          />
          <div className="mt-4 flex flex-col items-end gap-2">
            <button type="button" onClick={onSend} disabled={sending} aria-busy={sending || undefined} className={sendButton}>
              {signedIn
                ? <>{sending ? spinner : null}{sending ? t("sending") : t("continue")}{sending ? null : <ArrowRight size={15} aria-hidden="true" />}</>
                : <>{sending ? spinner : <Lock size={15} aria-hidden="true" />}{sending ? t("sending") : t("send")}</>}
            </button>
            {sendError ? <p role="alert" className="text-sm text-(color:--ink)">{sendError}</p> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
