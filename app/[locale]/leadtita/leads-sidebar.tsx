"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AtSign, Check, ChevronRight, Copy, LayoutDashboard, Lightbulb, LoaderCircle, Maximize2, Search, Sparkles, Star, X, Plus } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useActiveBusinessId } from "@/app/active-business";
import { getMessageModelPresets } from "@/lib/message-model-presets";
import { getOwner, subscribe } from "@/lib/client/swr-cache";
import { prefetch, useSwr } from "@/lib/client/use-swr";
import { ModelLegend, ModelText } from "./message-model-text";
import { LEAD_DRAG_TYPE, requestLeadMention, type MentionLeadOption } from "@/app/[locale]/lead-suite/lead-mention-popover";
import { invalidateSidebarLeads, messageModelsQuery, SIDEBAR_VIEWS, sidebarSearchQuery, sidebarViewQuery, type MessageModel, type SidebarView } from "./leads-sidebar-queries";

type View = SidebarView;
type SidebarTab = "leads" | "messages";
type Lead = MentionLeadOption;
const VIEWS = SIDEBAR_VIEWS;
/** Pausa al teclear antes de buscar. */
const SEARCH_DEBOUNCE_MS = 200;
/** Lo cacheado del panel se revalida si tiene más de esto al volver a verse (los contactos desde el chat no avisan al panel). */
const PANEL_FRESH_MS = 15_000;
// Predefinidos del sistema (solo lectura, en el idioma activo): se listan siempre junto a los del usuario.

// Open/closed survives reloads; starts closed (memory fallback when storage is blocked).
const OPEN_KEY = "leadta:leadtita-leads-open";
let openMemory = false;
const openListeners = new Set<() => void>();
function readOpen() {
  try { return localStorage.getItem(OPEN_KEY) === "1"; } catch { return openMemory; }
}
function writeOpen(value: boolean) {
  openMemory = value;
  try { localStorage.setItem(OPEN_KEY, value ? "1" : "0"); } catch { /* memory keeps it for this tab */ }
  openListeners.forEach((listener) => listener());
}
function subscribeOpen(listener: () => void) {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}

/** Right-hand Lead Suite panel of Leadtita: search, saved / recent / contacted leads, one click to @mention in the chat. */
export function LeadsSidebar() {
  const t = useTranslations("leadSuiteChat.leadsSidebar");
  const ts = useTranslations("leadSuiteChat");
  const tm = useTranslations("leadtitaModels");
  const locale = useLocale();
  const presetModels = useMemo<MessageModel[]>(() => getMessageModelPresets(locale).map((preset) => ({ ...preset, isDefault: false })), [locale]);
  const open = useSyncExternalStore(subscribeOpen, readOpen, () => false);
  const [view, setView] = useState<View>("saved");
  const [activeTab, setActiveTab] = useState<SidebarTab>("leads");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  // Última lista de búsqueda mostrada: al teclear se conserva mientras llega la del texto nuevo.
  const [lastSearch, setLastSearch] = useState<Lead[]>([]);
  const [modelsAction, setModelsAction] = useState(false);
  const [expandedModel, setExpandedModel] = useState<MessageModel | null>(null);
  const [openContexts, setOpenContexts] = useState<ReadonlySet<string>>(new Set());
  const [usingPreset, setUsingPreset] = useState<string | null>(null);
  const [modelError, setModelError] = useState("");
  const [addingModel, setAddingModel] = useState(false);
  const [editingModel, setEditingModel] = useState<string | null>(null);
  const [editModelName, setEditModelName] = useState("");
  const [modelText, setModelText] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const expandedModelDialogRef = useRef<HTMLDialogElement>(null);
  const term = query.trim();
  // Los leads son del negocio activo: al cambiar se vacía la búsqueda; las listas ya van separadas por negocio en la caché.
  const businessId = useActiveBusinessId();
  const owner = useSyncExternalStore(subscribe, getOwner, () => null);
  const [shownBusiness, setShownBusiness] = useState(businessId);
  if (shownBusiness !== businessId) {
    setShownBusiness(businessId);
    setQuery("");
  }
  if (!term && debounced) setDebounced("");
  useEffect(() => {
    if (!term) return;
    const timer = window.setTimeout(() => setDebounced(term.toLowerCase()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [term]);
  // Clave = usuario + negocio + (sub-tab o búsqueda): cada lista se cachea aparte y se muestra al instante al volver a ella.
  const searching = term !== "";
  const leadsQuery = searching ? sidebarSearchQuery(debounced) : sidebarViewQuery(view);
  const leadsOn = open && activeTab === "leads";
  const leadsSwr = useSwr(leadsQuery, { enabled: leadsOn && (!searching || debounced !== ""), maxAgeMs: PANEL_FRESH_MS });
  if (searching && leadsSwr.data && leadsSwr.data.items !== lastSearch) setLastSearch(leadsSwr.data.items);
  if (!searching && lastSearch.length) setLastSearch([]);
  const leads = leadsSwr.data?.items ?? (searching ? lastSearch : []);
  const status: "loading" | "ready" | "error" = leadsSwr.data ? "ready" : leadsSwr.error ? "error" : "loading";
  const hasLeadsData = Boolean(leadsSwr.data);

  const modelsSwr = useSwr(messageModelsQuery(), { enabled: open && activeTab === "messages", maxAgeMs: PANEL_FRESH_MS });
  const models = modelsSwr.data?.items ?? [];
  const modelsStatus: "loading" | "ready" | "error" = modelsSwr.data ? "ready" : modelsSwr.error ? "error" : "loading";

  // Con la lista activa a la vista se precargan las otras dos sub-tabs y los mensajes: al tocarlas ya están (y se revalidan en segundo plano).
  useEffect(() => {
    if (!owner || !leadsOn || searching || !hasLeadsData) return;
    for (const other of VIEWS) if (other !== view) prefetch(sidebarViewQuery(other), businessId, PANEL_FRESH_MS);
    prefetch(messageModelsQuery(), businessId, PANEL_FRESH_MS);
  }, [owner, leadsOn, searching, hasLeadsData, view, businessId]);

  const close = () => { writeOpen(false); requestAnimationFrame(() => toggleRef.current?.focus()); };

  useEffect(() => {
    const dialog = expandedModelDialogRef.current;
    if (expandedModel && dialog && !dialog.open) dialog.showModal();
  }, [expandedModel]);

  async function toggleSaved(lead: Lead) {
    const saved = !lead.saved;
    const { params } = leadsQuery;
    const removesRow = view === "saved" && !searching;
    const apply = (value: boolean) => leadsSwr.mutate((data) => ({ ...data, items: data.items.flatMap((item) => item.id !== lead.id ? [item] : !value && removesRow ? [] : [{ ...item, saved: value }]) }));
    apply(saved);
    try {
      const response = await fetch("/api/lead-suite/leads/saved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId: lead.id, saved }) });
      if (!response.ok) throw new Error(String(response.status));
      // Las demás listas del panel (Guardados, búsquedas) cambiaron: se revalidan al mostrarse. La actual ya quedó al día.
      invalidateSidebarLeads(params);
    } catch {
      // Unsaving from the saved tab removed the row: reload it instead of guessing its position.
      if (!saved && removesRow) leadsSwr.refresh();
      else apply(!saved);
    }
  }

  async function updateModel(method: "POST" | "PATCH" | "DELETE", payload: Record<string, string | boolean>, errorKey: string) {
    setModelsAction(true); setModelError("");
    try {
      const queryString = method === "DELETE" ? `?id=${encodeURIComponent(String(payload.id))}` : "";
      const response = await fetch(`/api/lead-suite/chat/message-models${queryString}`, {
        method,
        ...(method !== "DELETE" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
      });
      if (!response.ok) throw new Error();
      if (method === "DELETE") modelsSwr.mutate((data) => ({ items: data.items.filter((item) => item.id !== payload.id) }));
      else {
        const saved = await response.json() as { item: MessageModel };
        modelsSwr.mutate((data) => ({ items: method === "POST" ? [saved.item, ...data.items.filter((item) => item.id !== saved.item.id).map((item) => saved.item.isDefault ? { ...item, isDefault: false } : item)] : data.items.map((item) => item.id === saved.item.id ? saved.item : { ...item, isDefault: saved.item.isDefault ? false : item.isDefault }) }));
      }
      return true;
    } catch { setModelError(t(errorKey)); return false; }
    finally { setModelsAction(false); }
  }

  /** "Usar este modelo": guarda una copia propia ya marcada por defecto (POST existente con isDefault); Leadtita redacta con el modelo por defecto. */
  async function applyPreset(model: MessageModel) {
    setUsingPreset(model.id);
    await updateModel("POST", { name: model.name, text: model.text, isDefault: true }, "modelError");
    setUsingPreset(null);
  }

  async function saveModel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modelText.trim()) return;
    const ok = await updateModel("POST", { text: modelText.trim() }, "modelError");
    if (ok) { setModelText(""); setAddingModel(false); }
  }

  async function renameModel(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (!editModelName.trim()) return;
    if (await updateModel("PATCH", { id, name: editModelName.trim() }, "modelError")) setEditingModel(null);
  }

  const empty = term ? t("emptySearch") : t(`empty.${view}`);
  // Both stay mounted so open/close can animate; the closed side is inert (no focus, no screen reader).
  return (
    <>
    <button ref={toggleRef} type="button" className={`leads-sidebar__tab${open ? " is-open" : ""}`} onPointerEnter={() => { if (!open && !searching) prefetch(sidebarViewQuery(view), businessId, PANEL_FRESH_MS); }} onFocus={() => { if (!open && !searching) prefetch(sidebarViewQuery(view), businessId, PANEL_FRESH_MS); }} onClick={() => { if (open) { close(); return; } writeOpen(true); window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 50); }} aria-expanded={open} aria-controls="leads-sidebar" aria-label={t("title")} title={t("title")}>
      <LayoutDashboard aria-hidden="true" size={22} strokeWidth={1.9} /><span>{t("title")}</span>
    </button>
    <aside id="leads-sidebar" className={`leads-sidebar${open ? " is-open" : ""}`} inert={!open} aria-labelledby="leads-sidebar-title" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      <div className="leads-sidebar__panel">
      <header className="leads-sidebar__head">
        <h2 id="leads-sidebar-title">{t("title")}</h2>
        <button type="button" className="leads-sidebar__close" onClick={close} aria-label={t("close")} title={t("close")}><X aria-hidden="true" size={18} /></button>
      </header>
      <div className="leads-sidebar__section-tabs" role="tablist" aria-label={t("title")}>
        {(["leads", "messages"] as const).map((tab) => <button key={tab} type="button" role="tab" id={`leads-sidebar-tab-${tab}`} aria-controls={`leads-sidebar-panel-${tab}`} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1} onClick={() => { setActiveTab(tab); setQuery(""); }} onKeyDown={(event) => { if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); const next = activeTab === "leads" ? "messages" : "leads"; setActiveTab(next); document.getElementById(`leads-sidebar-tab-${next}`)?.focus(); } }}>{t(tab === "leads" ? "leadsTab" : "messagesTab")}</button>)}
      </div>
      {activeTab === "leads" ? <div id="leads-sidebar-panel-leads" role="tabpanel" aria-labelledby="leads-sidebar-tab-leads" className="leads-sidebar__tab-panel">
      <label className="leads-sidebar__search">
        <Search aria-hidden="true" size={15} />
        <span className="ls-chat__sr">{t("search")}</span>
        <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} maxLength={80} />
      </label>
      {term ? null : (
        <div className="leads-sidebar__tabs" role="tablist" aria-label={t("title")}>
          {VIEWS.map((value) => (
            <button key={value} type="button" role="tab" aria-selected={view === value} className="leads-sidebar__view" onClick={() => setView(value)}>{t(`views.${value}`)}</button>
          ))}
        </div>
      )}
      <p className="leads-sidebar__hint">{t("hint")}</p>
      <div className="leads-sidebar__list" role={term ? undefined : "tabpanel"} aria-busy={status === "loading"}>
        {status === "loading" && !leads.length ? <p className="leads-sidebar__state" role="status"><LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} />{ts("mentionLoading")}</p>
          : status === "error" ? <p className="leads-sidebar__state" role="alert">{t("error")} <button type="button" onClick={() => leadsSwr.refresh()}>{ts("retry")}</button></p>
            : !leads.length ? <p className="leads-sidebar__state">{empty}</p>
              : (
                <ul>
                  {leads.map((lead) => (
                    <li key={lead.id} className="leads-sidebar__item">
                      <button
                        type="button"
                        className="leads-sidebar__lead"
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData(LEAD_DRAG_TYPE, JSON.stringify({ id: lead.id, name: lead.name }));
                          event.dataTransfer.setData("text/plain", `@${lead.name}`);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => requestLeadMention(lead)} aria-label={t("mention", { lead: lead.name })} title={t("mention", { lead: lead.name })}>
                        <span className="leads-sidebar__lead-top">
                          <span className="leads-sidebar__name">{lead.name}</span>
                          {lead.contactStatus ? <span className={`ls-chat__mention-status is-${lead.contactStatus}`}>{ts(`statuses.${lead.contactStatus}`)}</span> : null}
                        </span>
                        <span className="leads-sidebar__meta">{[lead.category, lead.city, view === "recent" && !term && lead.batchDate ? new Date(lead.batchDate).toLocaleDateString(locale, { day: "numeric", month: "short" }) : ""].filter(Boolean).join(" · ") || ts("mentionLead")}</span>
                        <AtSign className="leads-sidebar__at" aria-hidden="true" size={15} />
                      </button>
                      <button type="button" className="leads-sidebar__save" onClick={() => void toggleSaved(lead)} aria-pressed={Boolean(lead.saved)} aria-label={t(lead.saved ? "unsave" : "save", { lead: lead.name })} title={t(lead.saved ? "unsave" : "save", { lead: lead.name })}>
                        <Star aria-hidden="true" size={16} fill={lead.saved ? "currentColor" : "none"} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
      </div>
      <Link className="leads-sidebar__all" href="/lead-suite">{t("viewAll")}<ChevronRight aria-hidden="true" size={15} /></Link>
      </div> : <div id="leads-sidebar-panel-messages" role="tabpanel" aria-labelledby="leads-sidebar-tab-messages" className="leads-sidebar__tab-panel leads-sidebar__models">
        {modelsStatus === "loading" ? <p className="leads-sidebar__state" role="status"><LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} />{t("loadingModels")}</p>
          : modelsStatus === "error" ? <p className="leads-sidebar__state" role="alert">{t("modelError")} <button type="button" onClick={() => modelsSwr.refresh()}>{ts("retry")}</button></p> : null}
        {modelError && modelsStatus === "ready" ? <p className="leads-sidebar__model-error" role="alert">{modelError}</p> : null}
        {addingModel ? <form className="leads-sidebar__model-form" onSubmit={(event) => void saveModel(event)}>
          <label>{t("modelText")}<textarea value={modelText} onChange={(event) => setModelText(event.target.value)} placeholder={t("textPlaceholder")} maxLength={4096} rows={5} required /></label>
          <p>{t("nameGenerated")}</p>
          <div><button type="submit" disabled={modelsAction || !modelText.trim()}>{modelsAction ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={14} /> : null}{t("saveModel")}</button><button type="button" onClick={() => { setAddingModel(false); setModelText(""); }}>{t("cancel")}</button></div>
        </form> : <button type="button" className="leads-sidebar__add-model" onClick={() => setAddingModel(true)}><Plus aria-hidden="true" size={16} />{t("addModel")}</button>}
        <ModelLegend auto={tm("legendAuto")} manual={tm("legendManual")} use={tm("legendUse")} />
        <ul className="leads-sidebar__model-list">
          {(modelsStatus === "ready" ? models : []).map((model) => <li key={model.id} className="leads-sidebar__model">
                <div className="leads-sidebar__model-heading"><strong>{model.name}</strong>{model.isDefault ? <span className="leads-sidebar__default">{t("defaultBadge")}</span> : null}</div>
                <button type="button" className="leads-sidebar__model-preview" onClick={() => setExpandedModel(model)} aria-label={t("readFullMessage", { name: model.name })}>{model.text}</button>
                <div className="leads-sidebar__model-actions">
                  <button type="button" disabled={modelsAction} onClick={() => { setEditingModel(model.id); setEditModelName(model.name); }}>{t("renameModel")}</button>
                  <button type="button" disabled={modelsAction} onClick={() => void updateModel("PATCH", { id: model.id, isDefault: !model.isDefault }, "defaultError")}>{t("makeDefault")}</button>
                  <button type="button" disabled={modelsAction} onClick={() => void updateModel("DELETE", { id: model.id }, "removeError")}>{t("removeModel")}</button>
                </div>
                {editingModel === model.id ? <form className="leads-sidebar__model-rename" onSubmit={(event) => void renameModel(event, model.id)}>
                  <label><span>{t("modelName")}</span><input value={editModelName} onChange={(event) => setEditModelName(event.target.value)} maxLength={80} required autoFocus /></label>
                  <div><button type="submit" disabled={modelsAction || !editModelName.trim()}>{modelsAction ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={14} /> : null}{t("saveModelName")}</button><button type="button" onClick={() => setEditingModel(null)}>{t("cancel")}</button></div>
                </form> : null}
              </li>)}
          {presetModels.map((model) => {
            const saved = models.find((item) => item.text === model.text);
            const inUse = saved?.isDefault === true;
            const replacesDefault = !inUse && models.some((item) => item.isDefault);
            const contextOpen = openContexts.has(model.id);
            return <li key={model.id} data-preset="" className={`flex flex-col gap-2.5 rounded-xl border bg-(--paper) p-3 transition-[border-color,box-shadow] duration-150 hover:border-(--ash-400) hover:shadow-[0_2px_10px_rgb(23_25_24/8%)] focus-within:border-(--lime-dark) ${inUse ? "border-(--lime-dark) shadow-[0_0_0_1px_var(--lime-dark)]" : "border-(--line)"}`}>
              <div>
                <div className="leads-sidebar__model-heading"><strong>{model.name}</strong><span className="shrink-0 rounded-full bg-(--ash-150) px-[7px] py-[3px] text-[10px] font-bold text-(color:--ash-700)">{t("presetBadge")}</span></div>
                {model.scope ? <p className="m-0 mt-0.5 text-[11px] leading-snug text-(color:--ash-600)">{model.scope}</p> : null}
              </div>
              <button type="button" onClick={() => setExpandedModel(model)} aria-label={t("readFullMessage", { name: model.name })} className="group/preview block w-full cursor-zoom-in rounded-lg bg-(--ash-50) p-2.5 text-left text-[12.5px] leading-[1.75] text-(color:--ash-700) transition-colors hover:bg-(--ash-100) hover:text-(color:--ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--lime-dark)">
                <span className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere]"><ModelText text={model.text} /></span>
                <span className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-(color:--ash-600) group-hover/preview:text-(color:--ink)"><Maximize2 aria-hidden="true" size={12} />{tm("viewFull")}</span>
              </button>
              {model.context ? <button type="button" aria-expanded={contextOpen} onClick={() => setOpenContexts((current) => { const next = new Set(current); if (!next.delete(model.id)) next.add(model.id); return next; })} className="block w-full cursor-pointer rounded-sm border-0 border-l-2 border-solid border-(--lime) bg-transparent py-0.5 pr-1 pl-2.5 text-left text-[11.5px] leading-normal text-(color:--ash-600) transition-colors hover:text-(color:--ash-800) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--lime-dark)">
                <span className="flex items-center gap-1 font-bold text-(color:--ink)"><Lightbulb aria-hidden="true" size={13} />{t("presetContext")}<ChevronRight aria-hidden="true" size={13} className={`ml-auto transition-transform ${contextOpen ? "rotate-90" : ""}`} /></span>
                <span className={`mt-0.5 whitespace-pre-wrap ${contextOpen ? "block" : "line-clamp-2"}`}>{model.context}</span>
              </button> : null}
              <div className="grid gap-1.5">
                <button type="button" disabled={modelsAction || modelsStatus !== "ready" || inUse} onClick={() => void applyPreset(model)} title={tm("useHint")} className={`flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border-0 px-3 py-2 text-[13px] font-bold text-(color:--ash-950) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--ash-950) disabled:cursor-default ${inUse ? "bg-[color-mix(in_srgb,var(--lime)_35%,var(--paper))]" : "bg-(--lime) hover:bg-(--lime-dark) disabled:cursor-wait disabled:opacity-55"}`}>
                  {usingPreset === model.id ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> : inUse ? <Check aria-hidden="true" size={15} /> : <Sparkles aria-hidden="true" size={15} />}{inUse ? tm("inUse") : tm("useModel")}
                </button>
                {replacesDefault ? <p className="m-0 text-center text-[11px] leading-snug text-(color:--ash-600)">{tm("replacesDefault")}</p> : null}
                <button type="button" disabled={modelsAction || modelsStatus !== "ready"} onClick={() => void updateModel("POST", { name: model.name, text: model.text }, "modelError")} className="mx-auto inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded border-0 bg-transparent px-1 text-[11.5px] font-semibold text-(color:--ash-700) underline underline-offset-2 transition-colors hover:text-(color:--ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(color:--lime-dark) disabled:cursor-wait disabled:opacity-55"><Copy aria-hidden="true" size={13} />{t("duplicateModel")}</button>
              </div>
              {inUse ? <p className="sr-only" role="status">{tm("inUseStatus", { name: model.name })}</p> : null}
            </li>;
          })}
        </ul>
      </div>}
      </div>
    </aside>
    <dialog ref={expandedModelDialogRef} className="leads-sidebar__model-dialog" aria-labelledby="expanded-message-model-title" onClose={() => setExpandedModel(null)}>
      {expandedModel ? <>
        <header><h2 id="expanded-message-model-title">{expandedModel.name}</h2><button type="button" onClick={() => expandedModelDialogRef.current?.close()} aria-label={t("closeFullMessage")}><X aria-hidden="true" size={18} /></button></header>
        <p><ModelText text={expandedModel.text} /></p>
        {expandedModel.context ? <section className="mt-4 rounded-lg bg-(--ash-50) px-3 py-2.5"><h3 className="m-0 text-xs font-bold text-(color:--ink)">{t("presetContext")}</h3><p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-(color:--ash-700)">{expandedModel.context}</p></section> : null}
      </> : null}
    </dialog>
    </>
  );
}
