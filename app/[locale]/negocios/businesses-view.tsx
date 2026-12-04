"use client";

import { Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight, Building2, Check, CircleCheck, LoaderCircle, MapPin, MoreHorizontal, Plus, Search, Settings2, Trash2 } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { Favicon } from "@/app/[locale]/explorar/explore-steps";
import { ExploreInput } from "@/app/landing/explore-input";
import { ACTIVE_BUSINESS_EVENT, StarterPill } from "@/app/app-sidebar";
import { Popover, usePopover } from "@/app/ui/popover";
import { splitCompetitors } from "@/lib/explore/types";
import type { Business } from "@/lib/workspace/types";
import { CARD, EmptyState, ErrorBanner, FOCUS, LABEL, LoadingState, PageHeader, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage } from "@/app/workspace/workspace-ui";
import { roleIn, useTeamAccess, withMemberBusinesses, type TeamRole } from "@/app/team-access";
import { RoleChip } from "@/app/[locale]/teams/team-ui";
import { BusinessEditDialog, DIALOG, DIALOG_ERROR, useModalDialog } from "./business-edit-dialog";

const MENU_ITEM = "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-(color:--ink) hover:bg-(--ash-50) disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(color:--ink)";
const DANGER_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#8a1c12] px-5 text-sm font-semibold text-(color:--paper) hover:bg-[#6f160e] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

function cleanDomain(value: string) {
  return value.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");
}

type Competitor = Business["competitors"][number];

function CompetitorList({ items }: { items: readonly Competitor[] }) {
  return (
    <ul className="mt-3 grid grid-cols-1 gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
      {items.map((item) => (
        <li key={item.domain || item.name} className="flex min-w-0 items-center gap-3 rounded-lg border border-(color:--line) bg-(--ash-50) p-3">
          <Favicon domain={item.domain} size={32} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{item.name}</p>
            {item.domain ? <p className="truncate text-xs text-(color:--muted)">{cleanDomain(item.domain)}</p> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CompetitorGroup({ title, items }: { title: string; items: readonly Competitor[] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} className="mt-4">
      <h4 className="text-xs font-semibold text-(color:--ash-700)">{title}</h4>
      <CompetitorList items={items} />
    </section>
  );
}

type CardActions = { onManage: () => void; onActivate: () => void; onDelete: () => void };
// El último negocio no se puede borrar (el servidor responde 409 last_business).

function BusinessActions({ business, active, busy, canDelete, role, actions }: { business: Business; active: boolean; busy: boolean; canDelete: boolean; role: TeamRole; actions: CardActions }) {
  const t = useTranslations("Workspace.businesses");
  const menu = usePopover({ menu: true });
  const label = t("actionsLabel", { name: business.name });
  const run = (action: () => void) => { menu.close(); action(); };
  // Negocio de un equipo: el vendedor solo lo activa; el admin lo configura pero no lo borra (eso es del dueño).
  const canManage = role !== "seller";
  const showDelete = role === "owner";
  if (!canManage && active) return null;
  return (
    <>
      <button {...menu.triggerProps} type="button" aria-haspopup="menu" aria-label={label} data-business-actions="" disabled={busy}
        className={`${SECONDARY_BUTTON} w-11 px-0`}>
        {busy ? <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <MoreHorizontal size={18} aria-hidden="true" />}
      </button>
      <Popover {...menu.popoverProps} role="menu" aria-label={label} placement="bottom-end" className="min-w-60 rounded-xl border border-(color:--line) bg-(--paper) p-1 shadow-[0_18px_40px_-20px_rgb(23_25_24/0.35)]">
        {canManage ? (
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => run(actions.onManage)}>
            <Settings2 size={16} aria-hidden="true" />{t("manage")}
          </button>
        ) : null}
        {active ? null : (
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => run(actions.onActivate)}>
            <CircleCheck size={16} aria-hidden="true" />{t("makeActive")}
          </button>
        )}
        {!showDelete ? null : canDelete ? (
          <button type="button" role="menuitem" className={`${MENU_ITEM} text-[#8a1c12] hover:bg-[#fff6f5]`} onClick={() => run(actions.onDelete)}>
            <Trash2 size={16} aria-hidden="true" />{t("delete")}
          </button>
        ) : (
          <div role="menuitem" aria-disabled="true" aria-describedby={`${menu.popoverProps.id}-last`} className="flex w-full cursor-not-allowed items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm text-(color:--muted)">
            <Trash2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="grid gap-0.5">
              <span className="font-medium">{t("delete")}</span>
              <span id={`${menu.popoverProps.id}-last`} className="text-xs">{t("deleteLastHint")}</span>
            </span>
          </div>
        )}
      </Popover>
    </>
  );
}

function BusinessCard({ business, active, busy, canDelete, role, actions }: { business: Business; active: boolean; busy: boolean; canDelete: boolean; role: TeamRole; actions: CardActions }) {
  const t = useTranslations("Workspace.businesses");
  const titleId = `business-${business.id}`;
  const groups = splitCompetitors(business.competitors);
  return (
    <article className={`${CARD} @container`} aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center gap-4">
        <Favicon domain={business.domain} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 id={titleId} className="truncate text-lg font-semibold tracking-tight">{business.name}</h2>
            {active ? <span className="shrink-0 rounded-full bg-(--lime) px-2.5 py-0.5 text-[11px] font-semibold text-(color:--ink)">{t("activeChip")}</span> : null}
            {role === "owner" ? null : <RoleChip role={role} />}
          </div>
          {business.domain ? <p className="truncate text-sm text-(color:--muted)">{cleanDomain(business.domain)}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Las campañas son las del negocio activo: solo el activo enlaza; los demás se activan primero ("Usar como negocio activo"). */}
          {active ? (
            <Link href="/campanas" className={SECONDARY_BUTTON}>
              {t("viewCampaigns")}<ArrowRight size={16} aria-hidden="true" />
            </Link>
          ) : null}
          <BusinessActions business={business} active={active} busy={busy} canDelete={canDelete} role={role} actions={actions} />
        </div>
      </div>
      {business.summary ? <p className="mt-4 max-w-3xl text-[15px] leading-relaxed text-(color:--ash-800)">{business.summary}</p> : null}
      <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1 text-xs text-(color:--ash-700)">
        <MapPin size={13} aria-hidden="true" />{t("location")}: {business.location || t("noLocation")}
      </p>

      <div className="mt-6 grid grid-cols-1 gap-6 border-t border-(color:--line) pt-5 @xl:grid-cols-2">
        {business.headline || business.valueProps.length ? (
          <div>
            <h3 className={LABEL}>{t("valueProps")}</h3>
            {business.headline ? <p className="mt-2 font-semibold tracking-tight">{business.headline}</p> : null}
            <ul className="mt-2 space-y-1.5">
              {business.valueProps.map((item) => (
                <li key={item} className="flex min-w-0 items-start gap-2 text-sm wrap-anywhere text-(color:--ash-800)">
                  <Check size={16} className="mt-0.5 shrink-0 text-(color:--lime-dark)" aria-hidden="true" />{item}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {business.buyerSearches.length ? (
          <div>
            <h3 className={LABEL}>{t("buyerSearches")}</h3>
            <ul className="mt-3 flex flex-wrap gap-2">
              {business.buyerSearches.map((item) => (
                <li key={item} className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full wrap-anywhere border border-(color:--line) bg-(--ash-50) px-3 py-1.5 text-xs text-(color:--ash-800)">
                  <Search size={13} className="text-(color:--muted)" aria-hidden="true" />{item}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="mt-6">
        <div className="flex items-center gap-2">
          <h3 className={LABEL}>{t("competitors")}</h3>
          <span className="rounded-full bg-(--ash-150) px-2 py-0.5 text-[11px] font-semibold text-(color:--ash-700)">{t("competitorsCount", { count: business.competitors.length })}</span>
        </div>
        {groups.scoped ? (
          <>
            <CompetitorGroup title={t("competitorsLocal")} items={groups.local} />
            <CompetitorGroup title={t("competitorsInternational")} items={groups.international} />
          </>
        ) : business.competitors.length ? (
          <CompetitorList items={business.competitors} />
        ) : null}
      </div>
    </article>
  );
}

/** Confirmación de "Eliminar": DELETE /api/businesses/<id>. */
function DeleteBusinessDialog({ business, onClose, onDeleted }: { business: Business; onClose: () => void; onDeleted: (activeId: string) => void }) {
  const t = useTranslations("Workspace.businesses");
  const errorMessage = useErrorMessage();
  const id = useId();
  const dialogRef = useModalDialog(onClose);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    setError("");
    const result = await requestJson<{ deletedId: string; activeId: string }>(`/api/businesses/${encodeURIComponent(business.id)}`, { method: "DELETE" });
    setDeleting(false);
    if (result.ok) onDeleted(result.data.activeId ?? "");
    else setError(result.error === "last_business" ? t("errLastBusiness") : errorMessage(result.error, result.status, t("errDelete")));
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={DIALOG} onCancel={(event) => { if (deleting) event.preventDefault(); }}>
      <div className="grid grid-cols-1 gap-4 p-5 sm:p-6">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight wrap-anywhere">{t("deleteTitle", { name: business.name })}</h2>
        <p id={`${id}-text`} className="text-sm leading-relaxed text-(color:--ash-800)">{t("deleteText")}</p>
        {error ? <p role="alert" className={DIALOG_ERROR}>{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={deleting} autoFocus onClick={() => dialogRef.current?.close()}>{t("cancel")}</button>
          <button type="button" className={DANGER_BUTTON} disabled={deleting} aria-busy={deleting || undefined} onClick={() => void confirm()}>
            {deleting ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}{t("deleteConfirm")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** El shell es estático: useSearchParams (?nuevo=1) necesita un límite de Suspense. */
export function BusinessesView() {
  const t = useTranslations("Workspace.businesses");
  return <Suspense fallback={<LoadingState label={t("loading")} />}><BusinessesContent /></Suspense>;
}

function BusinessesContent() {
  const t = useTranslations("Workspace.businesses");
  // ?nuevo=1 (sidebar "+ Nuevo negocio" y redirect de /onboarding?new=1) abre el input de exploración.
  const nuevo = useSearchParams().get("nuevo") === "1";
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const access = useTeamAccess();
  const [ownBusinesses, setBusinesses] = useState<Business[] | null>(null);
  // Propios + los de equipos a los que se unió (con su rol).
  const businesses = ownBusinesses && withMemberBusinesses(ownBusinesses, access.memberships);
  const [activeId, setActiveId] = useState("");
  // Tope de negocios del plan (lo calcula el servidor); null = sin tope.
  const [businessLimit, setBusinessLimit] = useState<number | null>(null);
  const [atLimit, setAtLimit] = useState(false);
  const [freePlan, setFreePlan] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [activating, setActivating] = useState("");
  const [editing, setEditing] = useState<Business | null>(null);
  const [deleting, setDeleting] = useState<Business | null>(null);
  const [exploreOpen, setExploreOpen] = useState(nuevo);
  const [lastNuevo, setLastNuevo] = useState(nuevo);
  // Navegar a ?nuevo=1 estando ya en /negocios no remonta la vista: abrir el input al cambiar el parámetro.
  if (nuevo !== lastNuevo) {
    setLastNuevo(nuevo);
    if (nuevo) setExploreOpen(true);
  }
  const selfDispatch = useRef(false);

  const load = useCallback(async () => {
    setError("");
    const result = await requestJson<{ businesses: Business[]; activeId?: string; businessLimit?: number | null; canCreateBusiness?: boolean; hasPaidPlan?: boolean }>("/api/businesses");
    if (result.ok) {
      setBusinessLimit(result.data.businessLimit ?? null);
      setAtLimit(result.data.canCreateBusiness === false);
      setFreePlan(result.data.hasPaidPlan === false);
      setBusinesses(result.data.businesses ?? []);
      setActiveId(result.data.activeId ?? "");
    } else if (result.status === 401) router.replace("/");
    else setError(errorMessage(result.error, result.status, t("errLoad")));
  }, [errorMessage, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    // El selector del sidebar también cambia el activo: recargar salvo cuando el aviso salió de esta vista.
    const onChange = () => { if (!selfDispatch.current) void load(); };
    window.addEventListener(ACTIVE_BUSINESS_EVENT, onChange);
    return () => { window.clearTimeout(timer); window.removeEventListener(ACTIVE_BUSINESS_EVENT, onChange); };
  }, [load]);

  /** Avisa al sidebar (y a otras vistas) que la lista o el activo cambiaron. */
  function notifyBusinesses() {
    selfDispatch.current = true;
    try { window.dispatchEvent(new Event(ACTIVE_BUSINESS_EVENT)); } finally { selfDispatch.current = false; }
  }

  async function activate(business: Business) {
    if (activating) return;
    setActivating(business.id);
    setActionError("");
    const result = await requestJson<{ activeId: string }>("/api/businesses/active", { method: "PATCH", body: JSON.stringify({ businessId: business.id }) });
    setActivating("");
    if (!result.ok) { setActionError(errorMessage(result.error, result.status, t("errActivate"))); return; }
    setActiveId(result.data.activeId || business.id);
    notifyBusinesses();
  }

  function saved(business: Business) {
    setBusinesses((current) => current?.map((item) => (item.id === business.id ? business : item)) ?? current);
    setEditing(null);
    notifyBusinesses();
  }

  function deleted(business: Business, nextActiveId: string) {
    setBusinesses((current) => current?.filter((item) => item.id !== business.id) ?? current);
    setActiveId(nextActiveId);
    setDeleting(null);
    notifyBusinesses();
    // La tarjeta ya no existe: el foco pasa a las acciones de la primera tarjeta que queda.
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-business-actions]")?.focus());
  }

  return (
    <section aria-labelledby="businesses-title">
      <PageHeader id="businesses-title" title={t("title")} intro={t("intro")} count={businesses ? t("count", { count: businesses.length }) : undefined}>
        {businesses?.length && access.canCreateBusiness ? <button type="button" className={`${PRIMARY_BUTTON} disabled:cursor-not-allowed disabled:bg-(--ash-150) disabled:text-(color:--muted) disabled:opacity-100`} disabled={atLimit} aria-describedby={atLimit ? "business-limit-note" : undefined} aria-expanded={atLimit ? undefined : exploreOpen} aria-controls="explore-business" onClick={() => setExploreOpen((open) => !open)}><Plus size={16} aria-hidden="true" />{t("newBusiness")}{atLimit && freePlan ? <StarterPill /> : null}</button> : null}
      </PageHeader>
      {atLimit && businessLimit !== null && businesses?.length && access.canCreateBusiness ? <p id="business-limit-note" role="status" className="mb-5 text-sm text-(color:--ash-700)">{t("limitReached", { max: businessLimit })}</p> : null}
      {exploreOpen && !atLimit && businesses?.length && access.canCreateBusiness ? <div id="explore-business" className="mb-5"><ExploreInput inline /></div> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {actionError ? <ErrorBanner message={actionError} /> : null}
      {!businesses && !error ? <LoadingState label={t("loading")} /> : null}
      {businesses && businesses.length === 0 && access.canCreateBusiness ? (
        <EmptyState Icon={Building2} title={t("emptyTitle")} text={t("emptyText")}><ExploreInput inline /></EmptyState>
      ) : null}
      {businesses?.length ? (
        <ul className="space-y-5">
          {businesses.map((business) => (
            <li key={business.id}>
              <BusinessCard
                business={business}
                active={business.id === activeId}
                busy={activating === business.id}
                canDelete={(ownBusinesses?.length ?? 0) > 1}
                role={roleIn(access, business.id)}
                actions={{
                  onManage: () => { setActionError(""); setEditing(business); },
                  onActivate: () => void activate(business),
                  onDelete: () => { setActionError(""); setDeleting(business); },
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? <BusinessEditDialog key={editing.id} business={editing} onClose={() => setEditing(null)} onSaved={saved} /> : null}
      {deleting ? <DeleteBusinessDialog key={deleting.id} business={deleting} onClose={() => setDeleting(null)} onDeleted={(next) => deleted(deleting, next)} /> : null}
    </section>
  );
}
