"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Columns3, Contact, LayoutList, ListFilter, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { CRM_GENERAL_LIST, CRM_LISTS_MAX, CRM_STAGES, canUnifyCrm, type CrmContact, type CrmList, type CrmMode, type CrmPage, type CrmStage } from "@/lib/crm";
import { Link } from "@/i18n/navigation";
import { readBusinessCache, subscribeBusinesses, useActiveBusinessId } from "@/app/active-business";
import { useTeamAccess, withMemberBusinesses } from "@/app/team-access";
import { EmptyState, ErrorBanner, LoadingState, PageHeader, PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { CrmKanban, crmUrl } from "./crm-kanban";
import { CrmPanel } from "./crm-panel";
import { CrmTable } from "./crm-table";
import { FIELD_CLASS, GHOST_BUTTON, ICON_BUTTON, STAGE_DOT, TAB_FOCUS } from "./crm-parts";

type View = "list" | "kanban";
type Meta = { businessId: string; mode: CrmMode; canUnify: boolean; lists: CrmList[] };
const VIEW_KEY = "leadta.crmView";
const SEARCH_DELAY_MS = 300;
const LIST_CACHE_MAX = 30;
type ListResult = { key: string; scope: string; data: CrmPage | null; error: boolean };

const SEGMENT = (on: boolean) => `inline-flex min-h-10 items-center gap-2 px-3.5 text-sm font-semibold ${on ? "bg-(--lime) text-(color:--ink)" : "bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`;
const LIST_TAB = (on: boolean) => `min-h-10 shrink-0 rounded-lg border px-3.5 text-sm font-semibold ${on ? "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`;

/** Un tablero por negocio activo: al cambiarlo todo el estado (lista, búsqueda, selección, ficha) vuelve a empezar. */
export function CrmView() {
  const activeBusinessId = useActiveBusinessId();
  return <CrmBoard key={activeBusinessId} activeBusinessId={activeBusinessId} />;
}

// Vista (lista o kanban) guardada en el navegador; se lee con useSyncExternalStore para no pisar el HTML del servidor.
const viewListeners = new Set<() => void>();
const readView = (): View => { try { return localStorage.getItem(VIEW_KEY) === "kanban" ? "kanban" : "list"; } catch { return "list"; } };
const subscribeView = (listener: () => void) => { viewListeners.add(listener); return () => { viewListeners.delete(listener); }; };
function writeView(next: View) {
  try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage bloqueado */ }
  viewListeners.forEach((listener) => listener());
}

function CrmBoard({ activeBusinessId }: { activeBusinessId: string }) {
  const t = useTranslations("Crm");
  const stages = useTranslations("Crm.stages");
  const businessList = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  const access = useTeamAccess();
  const [mode, setMode] = useState<CrmMode>("mine");
  const view = useSyncExternalStore(subscribeView, readView, () => "list" as View);
  const [list, setList] = useState(CRM_GENERAL_LIST);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [stage, setStage] = useState<"" | CrmStage>("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState<Meta | null>(null);
  // Cada respuesta lleva la clave de su consulta: solo se muestra si coincide con la actual (o es de la misma lista mientras se teclea / pagina).
  const [result, setResult] = useState<ListResult | null>(null);
  const [metaFailed, setMetaFailed] = useState(false);
  const [kanbanTotal, setKanbanTotal] = useState<{ key: string; total: number } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [metaKey, setMetaKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [listName, setListName] = useState("");
  const [listError, setListError] = useState("");
  const [cache] = useState(() => new Map<string, CrmPage>());

  useEffect(() => {
    const timer = setTimeout(() => { setQ(searchInput.trim()); setPage(1); }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Alcance disponible y listas (pestañas): una vez por modo, negocio o cambio de listas.
  useEffect(() => {
    let current = true;
    void requestJson<Meta>(`/api/crm?mode=${mode}&meta=1`).then((result) => {
      if (!current) return;
      if (result.ok) {
        setMeta(result.data);
        if (mode === "unified" && !result.data.canUnify) setMode("mine");
      } else if (result.status === 403) setMode("mine");
      else setMetaFailed(true);
    });
    return () => { current = false; };
  }, [mode, activeBusinessId, metaKey]);

  // Clave de la consulta (modo|lista|etapa|búsqueda|página) y alcance (modo|lista|etapa): misma lista = se conserva la anterior al teclear o paginar.
  const scopeKey = `${mode}|${list}|${stage}`;
  const listKey = `${scopeKey}|${q}|${page}`;
  const kanbanKey = `${mode}|${list}|${q}`;
  const cached = cache.get(listKey);
  const current = result?.key === listKey ? result : cached ? { key: listKey, scope: scopeKey, data: cached, error: false } : null;
  const shown = current ?? (result?.scope === scopeKey && !result.error ? result : null);
  const data = shown?.data ?? null;
  const loading = view === "list" && !current;

  // Página de la vista Lista: al cambiar la consulta se cancela la anterior; una respuesta tardía nunca pisa a la actual.
  useEffect(() => {
    if (view !== "list") return;
    const controller = new AbortController();
    void requestJson<CrmPage & { businessId: string }>(crmUrl({ mode, list, q }, { page: String(page), ...(stage ? { stage } : {}) }), { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      if (response.ok) {
        cache.delete(listKey);
        cache.set(listKey, response.data);
        if (cache.size > LIST_CACHE_MAX) cache.delete(cache.keys().next().value as string);
        setResult({ key: listKey, scope: scopeKey, data: response.data, error: false });
      } else setResult({ key: listKey, scope: scopeKey, data: null, error: true });
    });
    return () => controller.abort();
  }, [view, mode, list, q, stage, page, reloadKey, activeBusinessId, listKey, scopeKey, cache]);

  const onKanbanError = useCallback(() => setNotice(t("errSave")), [t]);
  const onKanbanLoaded = useCallback((total: number) => setKanbanTotal({ key: kanbanKey, total }), [kanbanKey]);
  const reload = useCallback(() => setReloadKey((value) => value + 1), []);

  const kanbanQuery = useMemo(() => ({ mode, list, q }), [mode, list, q]);
  const lists = meta?.lists ?? [];
  const canUnify = meta?.canUnify ?? canUnifyCrm(access.role);
  const noBusiness = meta !== null && !meta.businessId;
  const activeList = lists.find((item) => item.id === list);
  const businessName = withMemberBusinesses(businessList?.businesses ?? [], access.memberships).find((item) => item.id === activeBusinessId)?.name ?? "";
  const total = view === "list" ? data?.totalItems : kanbanTotal?.key === kanbanKey ? kanbanTotal.total : undefined;
  const items = data?.items ?? [];

  function openContact(contact: CrmContact) { setActiveId(contact.id); }
  function toggleSelected(id: string) {
    setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  async function submitList() {
    setListError("");
    const result = renaming && activeList
      ? await requestJson<{ list: CrmList }>(`/api/crm/lists/${encodeURIComponent(activeList.id)}`, { method: "PATCH", body: JSON.stringify({ name: listName }) })
      : await requestJson<{ list: CrmList }>("/api/crm/lists", { method: "POST", body: JSON.stringify({ name: listName }) });
    if (!result.ok) { setListError(result.status === 409 ? t("listErrorLimit") : result.status === 400 ? t("listErrorName") : t("listErrorGeneric")); return; }
    setCreating(false); setRenaming(false); setListName("");
    if (!renaming) { setList(result.data.list.id); setPage(1); }
    setMetaKey((value) => value + 1);
  }
  async function deleteList() {
    if (!activeList || !window.confirm(t("listDeleteConfirm", { name: activeList.name }))) return;
    const result = await requestJson<{ ok: boolean }>(`/api/crm/lists/${encodeURIComponent(activeList.id)}`, { method: "DELETE" });
    if (!result.ok) { setNotice(t("errSave")); return; }
    setList(CRM_GENERAL_LIST); setPage(1); setMetaKey((value) => value + 1); reload();
  }

  const count = total !== undefined && total !== null ? t("count", { count: total }) : undefined;
  const showToolbar = !noBusiness;

  return (
    <div>
      <PageHeader id="crm-title" title={t("title")} intro={businessName ? t("intro", { business: businessName }) : t("introNoBusiness")} count={count} />

      {noBusiness ? (
        <EmptyState Icon={Contact} title={t("noBusinessTitle")} text={t("noBusinessText")} cta={{ href: "/negocios", label: t("noBusinessCta") }} />
      ) : null}

      {showToolbar ? (
        <div className="flex flex-wrap items-center gap-3">
          {canUnify ? (
            <div role="group" aria-label={t("modeLabel")} className="inline-flex overflow-hidden rounded-lg border border-(color:--line)">
              {(["mine", "unified"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={mode === value} className={SEGMENT(mode === value)} onClick={() => { setMode(value); setList(CRM_GENERAL_LIST); setPage(1); setSelected(new Set()); setActiveId(""); }}>
                  {value === "mine" ? t("modeMine") : t("modeUnified")}
                </button>
              ))}
            </div>
          ) : null}
          <div role="group" aria-label={t("viewLabel")} className="inline-flex overflow-hidden rounded-lg border border-(color:--line)">
            <button type="button" aria-pressed={view === "list"} className={SEGMENT(view === "list")} onClick={() => writeView("list")}><LayoutList size={16} aria-hidden="true" />{t("viewList")}</button>
            <button type="button" aria-pressed={view === "kanban"} className={SEGMENT(view === "kanban")} onClick={() => writeView("kanban")}><Columns3 size={16} aria-hidden="true" />{t("viewKanban")}</button>
          </div>
          <div className="relative min-w-56 flex-1 sm:max-w-sm">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(color:--ash-500)" />
            <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} aria-label={t("searchLabel")} placeholder={t("searchPlaceholder")} className={`${FIELD_CLASS} pl-9`} maxLength={120} />
          </div>
          {view === "list" ? (
            <button type="button" aria-expanded={filterOpen} aria-controls="crm-filter" className={`${GHOST_BUTTON} ${stage ? "border-(color:--lime-dark)! bg-(--lime)! text-(color:--ink)!" : ""}`} onClick={() => setFilterOpen((open) => !open)}>
              <ListFilter size={16} aria-hidden="true" />{t("filter")}{stage ? `: ${stages(stage)}` : ""}
            </button>
          ) : null}
        </div>
      ) : null}

      {showToolbar && view === "list" && filterOpen ? (
        <div id="crm-filter" role="group" aria-label={t("filterStage")} className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-(color:--muted)">{t("filterStage")}</span>
          {(["", ...CRM_STAGES] as const).map((value) => (
            <button key={value || "all"} type="button" aria-pressed={stage === value} onClick={() => { setStage(value); setPage(1); }} className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold ${stage === value ? "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`}>
              {value ? <span aria-hidden="true" className={`size-2 rounded-full ${STAGE_DOT[value]}`} /> : null}{value ? stages(value) : t("filterAll")}
            </button>
          ))}
        </div>
      ) : null}

      {showToolbar ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label={t("listsLabel")} className="flex min-w-0 flex-wrap items-center gap-2">
            <button type="button" role="tab" aria-selected={list === CRM_GENERAL_LIST} className={LIST_TAB(list === CRM_GENERAL_LIST)} onClick={() => { setList(CRM_GENERAL_LIST); setPage(1); setRenaming(false); }}>{t("listGeneral")}</button>
            {lists.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={list === item.id} className={`${LIST_TAB(list === item.id)} max-w-48 truncate`} onClick={() => { setList(item.id); setPage(1); setRenaming(false); }}>{item.name}</button>
            ))}
            <button type="button" aria-label={t("listAdd")} title={t("listAdd")} disabled={lists.filter((item) => item.mine).length >= CRM_LISTS_MAX} className={`${GHOST_BUTTON} size-10 px-0!`} onClick={() => { setCreating((open) => !open); setRenaming(false); setListName(""); setListError(""); }}><Plus size={16} aria-hidden="true" /></button>
          </div>
          {activeList ? (
            <>
              <button type="button" className={ICON_BUTTON} aria-label={t("listRename")} title={t("listRename")} onClick={() => { setRenaming(true); setCreating(false); setListName(activeList.name); setListError(""); }}><Pencil size={15} aria-hidden="true" /></button>
              <button type="button" className={ICON_BUTTON} aria-label={t("listDelete")} title={t("listDelete")} onClick={() => void deleteList()}><Trash2 size={15} aria-hidden="true" /></button>
            </>
          ) : null}
          {creating || renaming ? (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void submitList(); }}>
              <input className={`${FIELD_CLASS} w-52`} value={listName} onChange={(event) => setListName(event.target.value)} placeholder={t("listNamePlaceholder")} aria-label={t("listNamePlaceholder")} maxLength={40} autoFocus required />
              <button type="submit" className={`${PRIMARY_BUTTON} min-h-10!`}>{renaming ? t("listRename") : t("listCreate")}</button>
              <button type="button" className={GHOST_BUTTON} onClick={() => { setCreating(false); setRenaming(false); setListError(""); }}>{t("listCancel")}</button>
              {listError ? <span role="alert" className="text-xs text-[#8a1c12]">{listError}</span> : null}
            </form>
          ) : null}
        </div>
      ) : null}

      {notice ? <div className="mt-4"><ErrorBanner message={notice} onRetry={() => { setNotice(""); reload(); }} /></div> : null}
      {(metaFailed || (view === "list" && current?.error)) && !notice && !noBusiness ? <div className="mt-4"><ErrorBanner message={t("errLoad")} onRetry={() => { setMetaFailed(false); setResult(null); reload(); setMetaKey((value) => value + 1); }} /></div> : null}

      {showToolbar ? (
        <div className="mt-4 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            {selected.size > 0 && view === "list" ? (
              <p className="mb-3 flex items-center gap-3 text-sm font-semibold text-(color:--ink)" role="status">
                {t("selected", { count: selected.size })}
                <button type="button" className={`${GHOST_BUTTON} min-h-8! px-2! text-xs!`} onClick={() => setSelected(new Set())}><X size={14} aria-hidden="true" />{t("clearSelection")}</button>
              </p>
            ) : null}
            {view === "kanban" ? (
              <CrmKanban queryKey={kanbanKey} query={kanbanQuery} reloadKey={reloadKey} activeId={activeId} showSeller={mode === "unified"} onOpen={openContact} onError={onKanbanError} onLoaded={onKanbanLoaded} onMoved={reload} />
            ) : loading && !data ? (
              <LoadingState label={t("loading")} />
            ) : data && items.length === 0 ? (
              <ListEmpty filtered={Boolean(q || stage)} customList={list !== CRM_GENERAL_LIST} />
            ) : data ? (
              <>
                <CrmTable items={items} selected={selected} activeId={activeId} showSeller={mode === "unified"} onToggle={toggleSelected}
                  onToggleAll={(checked) => setSelected((current) => { const next = new Set(current); for (const item of items) { if (checked) next.add(item.id); else next.delete(item.id); } return next; })}
                  onOpen={openContact} />
                {data.totalPages > 1 ? (
                  <nav className="mt-3 flex items-center justify-between gap-3" aria-label={t("pageOf", { page: data.page, total: data.totalPages })}>
                    <button type="button" className={GHOST_BUTTON} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>{t("prev")}</button>
                    <span className="text-sm text-(color:--muted)">{t("pageOf", { page: data.page, total: data.totalPages })}</span>
                    <button type="button" className={GHOST_BUTTON} disabled={data.page >= data.totalPages} onClick={() => setPage(data.page + 1)}>{t("next")}</button>
                  </nav>
                ) : null}
              </>
            ) : null}
          </div>
          {activeId ? <CrmPanel key={activeId} leadId={activeId} lists={lists} showSeller={mode === "unified"} onChanged={reload} onClose={() => setActiveId("")} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function ListEmpty({ filtered, customList }: { filtered: boolean; customList: boolean }) {
  const t = useTranslations("Crm");
  if (filtered) return <p className="rounded-xl border border-(color:--line) bg-(--paper) p-6 text-sm text-(color:--muted)">{t("emptyFiltered")}</p>;
  if (customList) return <p className="rounded-xl border border-(color:--line) bg-(--paper) p-6 text-sm text-(color:--muted)">{t("emptyList")}</p>;
  return <EmptyState Icon={Contact} title={t("emptyTitle")} text={t("emptyText")}><div className="flex justify-center"><Link href="/leadtita" className={PRIMARY_BUTTON}>{t("emptyCta")}</Link></div></EmptyState>;
}
