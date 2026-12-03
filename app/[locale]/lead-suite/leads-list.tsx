"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Archive, ArchiveRestore, Building2, ChevronDown, ChevronLeft, ChevronRight, Download, History, Search, UserRoundPlus } from "lucide-react";
import type { LeadContact, LeadContactStatus, LeadMatch } from "@/lib/lead-suite";
import { BrandMark } from "@/app/brand-logo";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { ContactForm, ContactList, type ContactFormTarget } from "./contact-form";
import { LeadSuiteBatches, useLeadsView, writeLeadsView, type LeadsView } from "./batches-view";

type Filter = "" | LeadContactStatus;
// registeredIn: nombre del otro negocio de la cuenta donde el lead ya estaba registrado (se agregó a este sin cobrar).
type LeadRow = LeadMatch & { registeredIn?: string };
type LeadsPage = { items: LeadRow[]; page: number; totalPages: number; businessId?: string };
type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: LeadsPage; archived: boolean };
type Toast = { id: number; text: string; undo?: { ids: string[]; archived: boolean } };

const filters: Filter[] = ["", "not_contacted", "contacted", "replied", "meeting", "won", "lost"];
const views: LeadsView[] = ["all", "lotes", "archived"];
const viewKeys = { all: "viewAll", lotes: "viewBatches", archived: "viewArchived" } as const;
const TOAST_MS = 8000;
const exportLinkClass = "auth-secondary-button ls-button min-h-10! px-3! text-[13px]!";

type HistoryState = { leadId: string; key: number; items?: LeadContact[]; error?: boolean };

/** Historial de contactos de un lead, con editar/eliminar en cada uno. Se pide solo al expandir. */
function LeadHistory({ leadId, reloadKey, saved, onEdit, onChanged }: { leadId: string; reloadKey: number; saved: LeadContact | null; onEdit: (contact: LeadContact) => void; onChanged: (lead: LeadMatch) => void }) {
  const t = useTranslations("leadSuite");
  const [state, setState] = useState<HistoryState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`/api/lead-suite/contacts?leadId=${encodeURIComponent(leadId)}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json().catch(() => null) as { items?: LeadContact[] } | null;
        if (controller.signal.aborted) return;
        setState(response.ok && body?.items ? { leadId, key: reloadKey, items: body.items } : { leadId, key: reloadKey, error: true });
      } catch {
        if (!controller.signal.aborted) setState({ leadId, key: reloadKey, error: true });
      }
    })();
    return () => controller.abort();
  }, [leadId, reloadKey]);

  if (!state || state.leadId !== leadId) return <p role="status" className="ls-muted ls-leads-loading"><BrandMark className="brand-mark-loading ls-loading-mark" />{t("loading")}</p>;
  if (state.error) return <p role="alert" className="ls-muted">{t("historyError")}</p>;
  if (!state.items?.length) return <p className="ls-muted">{t("historyEmpty")}</p>;
  return (
    <ContactList
      // El contacto recién guardado reemplaza al de la lista al instante: evita editar una versión vieja mientras se recarga.
      contacts={state.items.map((item) => (saved && item.id === saved.id ? saved : item))}
      onEdit={onEdit}
      onDeleted={({ deleted, leads }) => {
        setState((current) => current && current.items ? { ...current, items: current.items.filter((item) => !deleted.includes(item.id)) } : current);
        if (leads[0]) onChanged(leads[0]);
      }}
    />
  );
}

/** Todos los leads del usuario; "Cargar contacto" abre un formulario directo para ese lead. */
export function LeadSuiteLeads({ onSaved, refreshKey }: { onSaved: () => void; refreshKey: number }) {
  const t = useTranslations("leadSuite");
  const view = useLeadsView();
  const archivedView = view === "archived";
  const isList = view !== "lotes";
  const [filter, setFilter] = useState<Filter>("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [state, setState] = useState<State>({ status: "loading" });
  const [editing, setEditing] = useState<ContactFormTarget>(null);
  const [openLead, setOpenLead] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [lastSaved, setLastSaved] = useState<LeadContact | null>(null);
  const [saved, setSaved] = useState("");
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  // Cambiar de negocio descarta la lista del anterior y todo lo que dependía de ella (filtros, página, selección, formularios).
  const businessId = useActiveBusinessId();
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setFilter("");
    setQuery("");
    setSearch("");
    setPage(1);
    setState({ status: "loading" });
    setEditing(null);
    setOpenLead(null);
    setLastSaved(null);
    setSelected(new Set());
    setToast(null);
  }

  // Debounce de la búsqueda para no pedir en cada tecla.
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    // En Lotes no se pide la lista; al volver a Todos o Archivados se recarga.
    if (!isList) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    if (filter) params.set("status", filter);
    if (search) params.set("q", search);
    if (archivedView) params.set("archived", "1");
    (async () => {
      try {
        const response = await fetch(`/api/lead-suite/leads?${params}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json().catch(() => null) as LeadsPage | null;
        if (controller.signal.aborted || !isForActiveBusiness(businessId, body?.businessId)) return;
        setState(response.ok && body?.items ? { status: "ready", data: body, archived: archivedView } : { status: "error" });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    })();
    return () => controller.abort();
  }, [isList, archivedView, filter, search, page, refreshKey, reload, businessId]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  // Mientras llega la lista de la otra vista (Todos <-> Archivados) no se muestra la anterior: tendria las acciones equivocadas.
  const data = state.status === "ready" && state.archived === archivedView ? state.data : null;
  const selectedCount = data ? data.items.filter((lead) => selected.has(lead.id)).length : 0;
  const allSelected = Boolean(data?.items.length) && selectedCount === data?.items.length;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
  }, [selectedCount, allSelected]);
  // Export de Todos: mismo filtro y búsqueda (debounced) que la lista; sin parámetros = ruta pelada.
  const exportParams = new URLSearchParams();
  if (filter) exportParams.set("status", filter);
  if (search) exportParams.set("q", search);
  if (archivedView) exportParams.set("archived", "1");
  const exportQuery = exportParams.toString() ? `?${exportParams}` : "";
  // Export de seleccionados: mismas rutas con ?ids= (la vista Archivados sigue marcada); el servidor valida y acota los ids.
  const selectedParams = new URLSearchParams({ ids: data ? data.items.filter((lead) => selected.has(lead.id)).map((lead) => lead.id).join(",") : "" });
  if (archivedView) selectedParams.set("archived", "1");
  const selectedExportQuery = `?${selectedParams}`;

  // Actualiza la fila al instante; el refresco del dashboard la reordena o filtra después.
  function updateRow(lead: LeadMatch) {
    setState((current) => current.status === "ready"
      ? { ...current, data: { ...current.data, items: current.data.items.map((item) => (item.id === lead.id ? lead : item)) } }
      : current);
  }

  function toggleLead(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** Archiva o desarchiva con actualizacion optimista; si el servidor falla o no confirma todos los ids, vuelve a la lista previa. */
  async function setArchived(ids: string[], archived: boolean, undoable = true) {
    if (!ids.length || busy) return;
    const before = state;
    const gone = new Set(ids);
    setBusy(true);
    setSelected(new Set());
    setOpenLead((current) => (current && gone.has(current) ? null : current));
    setState((current) => current.status === "ready" ? { ...current, data: { ...current.data, items: current.data.items.filter((item) => !gone.has(item.id)) } } : current);
    try {
      const response = await fetch("/api/lead-suite/leads/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadIds: ids, archived }) });
      const body = await response.json().catch(() => null) as { ids?: string[] } | null;
      const confirmed = response.ok && Array.isArray(body?.ids) ? body.ids : [];
      const done = ids.filter((id) => confirmed.includes(id));
      if (done.length < ids.length) setState(before);
      setToast(done.length
        ? { id: Date.now(), text: t(archived ? "archivedToast" : "unarchivedToast", { count: done.length }), undo: undoable ? { ids: done, archived: !archived } : undefined }
        : { id: Date.now(), text: t("archiveError") });
    } catch {
      setState(before);
      setToast({ id: Date.now(), text: t("archiveError") });
    } finally {
      setBusy(false);
      setReload((key) => key + 1);
    }
  }

  return (
    <section className="ls-card" aria-label={t("myLeads")}>
      <h2 className="ls-card-title">{t("myLeads")}</h2>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div role="radiogroup" aria-label={t("viewLabel")} className="filter-segments">
          {views.map((option) => (
            <label key={option} className={`filter-segment${view === option ? " is-selected" : ""}`}>
              <input type="radio" name="ls-leads-view" value={option} checked={view === option} onChange={() => { setPage(1); setSelected(new Set()); writeLeadsView(option); }} />
              <span>{t(viewKeys[option])}</span>
            </label>
          ))}
        </div>
        {isList && (
          <div className="flex flex-wrap gap-2">
            <a className={exportLinkClass} href={`/api/export/csv${exportQuery}`} download><Download size={15} aria-hidden />{t("exportCsv")}</a>
            <a className={exportLinkClass} href={`/api/export/xlsx${exportQuery}`} download><Download size={15} aria-hidden />{t("exportXlsx")}</a>
          </div>
        )}
      </div>

      {!isList ? <LeadSuiteBatches /> : <>
      <div className="ls-leads-toolbar">
        <label className="ls-leads-search">
          <Search size={15} aria-hidden />
          <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setSelected(new Set()); }} placeholder={t("searchLeads")} aria-label={t("searchLeads")} maxLength={120} />
        </label>
        <label className="flex items-center">
          <span className="sr-only">{t("statusLabel")}</span>
          <select
            className="min-h-10 w-full cursor-pointer rounded-full border border-(color:--ash-300) bg-(--paper) px-3 text-[13px] text-(color:--ink) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(color:--ash-800) sm:w-48"
            value={filter}
            onChange={(event) => { setFilter(event.target.value as Filter); setPage(1); setSelected(new Set()); }}
          >
            {filters.map((option) => <option key={option || "all"} value={option}>{option ? t(`statuses.${option}`) : t("allLeads")}</option>)}
          </select>
        </label>
      </div>

      <p className="ls-sr" role="status">{saved}</p>
      <div aria-live="polite" aria-busy={state.status === "loading"}>
        {state.status === "error" ? (
          <p role="alert" className="ls-muted">{t("leadsError")}</p>
        ) : !data ? (
          <p role="status" className="ls-muted ls-leads-loading"><BrandMark className="brand-mark-loading ls-loading-mark" />{t("loading")}</p>
        ) : data.items.length === 0 ? (
          <p className="ls-muted">{t(archivedView && !filter && !search ? "archivedEmpty" : "leadsEmpty")}</p>
        ) : (
          <>
          <div className="mb-2 flex min-h-10 flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--line) pb-2">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-(color:--ash-700)">
              <input
                ref={selectAllRef}
                type="checkbox"
                className="size-4 cursor-pointer accent-(--ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ink)"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(data.items.map((lead) => lead.id)))}
              />
              {selectedCount > 0 ? t("selectedCount", { count: selectedCount }) : t("selectAll")}
            </label>
            {selectedCount > 0 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("selectedCount", { count: selectedCount })}>
                <a className={exportLinkClass} href={`/api/export/csv${selectedExportQuery}`} download><Download size={15} aria-hidden />{t("exportCsv")}</a>
                <a className={exportLinkClass} href={`/api/export/xlsx${selectedExportQuery}`} download><Download size={15} aria-hidden />{t("exportXlsx")}</a>
                <button type="button" className="auth-secondary-button ls-button" disabled={busy} onClick={() => void setArchived(data.items.filter((lead) => selected.has(lead.id)).map((lead) => lead.id), !archivedView)}>
                  {archivedView ? <ArchiveRestore size={15} aria-hidden /> : <Archive size={15} aria-hidden />}{archivedView ? t("unarchive") : t("archive")}
                </button>
                <button type="button" className="auth-secondary-button ls-button" onClick={() => setSelected(new Set())}>{t("cancelSelection")}</button>
              </div>
            )}
          </div>
          <ul className="ls-leads">
            {data.items.map((lead) => (
              <li key={lead.id}>
                <div className="flex min-w-0 items-center gap-3">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 cursor-pointer accent-(--ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ink)"
                    checked={selected.has(lead.id)}
                    onChange={() => toggleLead(lead.id)}
                    aria-label={t("selectLead", { name: lead.name })}
                  />
                  <div className="ls-leads-info">
                    <strong>{lead.name}</strong>
                    <span className="ls-muted">{[lead.category, lead.city].filter(Boolean).join(" · ")}</span>
                    {lead.registeredIn && (
                      <span className="mt-1 inline-flex w-fit max-w-full items-center gap-1 rounded-md bg-(--ash-100) px-2 py-0.5 text-xs font-medium text-(color:--ash-700)" data-testid="ls-registered-in">
                        <Building2 size={12} aria-hidden className="shrink-0" />
                        <span className="min-w-0 truncate">{t("registeredIn", { business: lead.registeredIn })}</span>
                      </span>
                    )}
                  </div>
                </div>
                <span className="ls-chip" data-status={lead.contactStatus}>{t(`statuses.${lead.contactStatus}`)}</span>
                <div className="ls-leads-actions">
                  {lead.contactStatus !== "not_contacted" && (
                    <button
                      type="button"
                      className={`auth-secondary-button ls-button ls-history-toggle${openLead === lead.id ? " is-open" : ""}`}
                      aria-expanded={openLead === lead.id}
                      aria-controls={`ls-history-${lead.id}`}
                      aria-label={t("historyAria", { name: lead.name })}
                      onClick={() => setOpenLead((current) => (current === lead.id ? null : lead.id))}
                    >
                      <History size={15} aria-hidden />{t("history")}<ChevronDown size={14} aria-hidden className="ls-history-chevron" />
                    </button>
                  )}
                  {!archivedView && (
                    <button type="button" className="auth-secondary-button ls-button" onClick={(event) => { returnFocus.current = event.currentTarget; setSaved(""); setEditing({ lead }); }} aria-label={`${t("logContact")}: ${lead.name}`}>
                      <UserRoundPlus size={15} aria-hidden />{t("logContact")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="auth-secondary-button ls-button size-9! min-h-9! flex-none! p-0!"
                    disabled={busy}
                    onClick={() => void setArchived([lead.id], !archivedView)}
                    aria-label={t(archivedView ? "unarchiveAria" : "archiveAria", { name: lead.name })}
                    title={t(archivedView ? "unarchive" : "archive")}
                  >
                    {archivedView ? <ArchiveRestore size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
                  </button>
                </div>
                {openLead === lead.id && (
                  <div id={`ls-history-${lead.id}`} className="ls-history" role="region" aria-label={t("historyAria", { name: lead.name })}>
                    <LeadHistory
                      leadId={lead.id}
                      reloadKey={historyKey + refreshKey}
                      saved={lastSaved}
                      onEdit={(contact) => { returnFocus.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null; setSaved(""); setEditing({ lead, contact }); }}
                      onChanged={(updated) => { updateRow(updated); setSaved(t("contactDeleted")); onSaved(); }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
          </>
        )}
      </div>

      {data && data.totalPages > 1 && (
        <nav className="ls-leads-pager" aria-label={t("pagination")}>
          <button type="button" className="auth-secondary-button ls-icon-button" disabled={page <= 1} onClick={() => { setPage(page - 1); setSelected(new Set()); }} aria-label={t("prevPage")}><ChevronLeft size={15} aria-hidden /></button>
          <span className="ls-muted">{t("pageOf", { page: data.page, total: data.totalPages })}</span>
          <button type="button" className="auth-secondary-button ls-icon-button" disabled={page >= data.totalPages} onClick={() => { setPage(page + 1); setSelected(new Set()); }} aria-label={t("nextPage")}><ChevronRight size={15} aria-hidden /></button>
        </nav>
      )}
      </>}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center">
        {toast && (
          <div key={toast.id} className="pointer-events-auto flex max-w-full items-center gap-3 rounded-xl bg-(--ink) py-2 pr-2 pl-4 text-[13px] text-(color:--paper) shadow-lg">
            <span>{toast.text}</span>
            {toast.undo && (
              <button
                type="button"
                className="min-h-9 rounded-lg px-3 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--lime)"
                onClick={() => { const undo = toast.undo!; setToast(null); void setArchived(undo.ids, undo.archived, false); }}
              >
                {t("undo")}
              </button>
            )}
          </div>
        )}
      </div>
      <ContactForm
        target={editing}
        onClose={() => { setEditing(null); returnFocus.current?.focus(); }}
        onSaved={({ contact, lead }) => {
          updateRow(lead);
          setLastSaved(contact);
          setSaved(t("formSaved", { name: lead.name }));
          setEditing(null);
          setHistoryKey((key) => key + 1);
          returnFocus.current?.focus();
          onSaved();
        }}
      />
    </section>
  );
}
