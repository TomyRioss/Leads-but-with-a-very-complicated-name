"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Columns3, Contact, LayoutList, ListFilter, Search, X } from "lucide-react";
import { CRM_GENERAL_LIST, CRM_MOVE_MAX, CRM_STAGES, canUnifyCrm, type CrmContact, type CrmList, type CrmMode } from "@/lib/crm";
import { invalidateLeadSuite, useSwr } from "@/lib/client/use-swr";
import { Link } from "@/i18n/navigation";
import { readBusinessCache, subscribeBusinesses, useActiveBusinessId } from "@/app/active-business";
import { useTeamAccess, withMemberBusinesses } from "@/app/team-access";
import { EmptyState, ErrorBanner, LoadingState, PageHeader, PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { CrmColumnsDrawer } from "./crm-columns";
import { CrmKanban, type KanbanColumn } from "./crm-kanban";
import { crmBoardQuery, crmListQuery, type CrmBoardData, type CrmPageData } from "./crm-queries";
import { CrmDrawer } from "./crm-drawer";
import { CrmListTabs, MoveToListMenu } from "./crm-lists";
import { CrmPanel } from "./crm-panel";
import { CrmTable } from "./crm-table";
import { FIELD_CLASS, GHOST_BUTTON, STAGE_DOT, TAB_FOCUS, columnDot, useColumnLabel } from "./crm-parts";

type View = "list" | "kanban";
/** Alcance disponible y listas (pestañas): salen de la última respuesta de la lista o del kanban (ambas las traen). */
type Meta = { source: object; businessId: string; canUnify: boolean; lists: CrmList[] };
const VIEW_KEY = "leadta.crmView";
const SEARCH_DELAY_MS = 300;
/** Última respuesta de una consulta con el alcance (modo|lista|etapa) para el que se pidió: al teclear o paginar dentro de la misma lista se conserva mientras llega la nueva. */
type Held<T> = { scope: string; data: T } | null;

const SEGMENT = (on: boolean) => `inline-flex min-h-10 items-center gap-2 px-3.5 text-sm font-semibold ${on ? "bg-(--lime) text-(color:--ink)" : "bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`;

/**
 * Un tablero por negocio activo: al pasar de un negocio a OTRO todo el estado (lista, búsqueda, selección, ficha) vuelve a empezar.
 * Que el negocio activo pase de desconocido ("" mientras carga la lista de negocios) a conocido no reinicia nada: es el mismo negocio y
 * la caché SWR ya reutiliza el pedido que salió antes de conocerlo.
 */
export function CrmView() {
  const activeBusinessId = useActiveBusinessId();
  const [previous, setPrevious] = useState(activeBusinessId);
  const [epoch, setEpoch] = useState(0);
  if (activeBusinessId !== previous) {
    setPrevious(activeBusinessId);
    if (previous) setEpoch((value) => value + 1);
  }
  return <CrmBoard key={epoch} activeBusinessId={activeBusinessId} />;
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
  const columnLabel = useColumnLabel();
  const businessList = useSyncExternalStore(subscribeBusinesses, readBusinessCache, () => null);
  const access = useTeamAccess();
  const [mode, setMode] = useState<CrmMode>("mine");
  const view = useSyncExternalStore(subscribeView, readView, () => "list" as View);
  const [list, setList] = useState(CRM_GENERAL_LIST);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("");
  const [managingColumns, setManagingColumns] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [heldList, setHeldList] = useState<Held<CrmPageData>>(null);
  const [heldBoard, setHeldBoard] = useState<Held<CrmBoardData>>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState("");
  const [notice, setNotice] = useState("");
  const [moving, setMoving] = useState(false);
  const [info, setInfo] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => { setQ(searchInput.trim()); setPage(1); }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Clave de la consulta (modo|lista|etapa|búsqueda|página) y alcance (modo|lista|etapa). La caché SWR (lib/client/use-swr.ts) guarda cada respuesta bajo SU clave
  // (usuario + negocio + consulta): una respuesta tardía nunca pisa a la actual y se ve al instante lo ya visto, revalidado en segundo plano.
  const lists = meta?.lists ?? [];
  const scopeKey = `${mode}|${list}|${stage}`;
  const boardScope = `${mode}|${list}`;
  const errLoad = t("errLoad");
  // Tablero con columnas propias (lista con crm_lists.stages): sus columnas reemplazan a las 6 etapas. General y los tableros viejos siguen con CRM_STAGES.
  const activeList = lists.find((item) => item.id === list);
  const activeColumns = activeList?.columns ?? null;
  const listQuery = useMemo(() => crmListQuery({ mode, list, q, stage, page, byColumn: Boolean(activeColumns) }, errLoad), [mode, list, q, stage, page, activeColumns, errLoad]);
  const boardQuery = useMemo(() => crmBoardQuery({ mode, list, q }, errLoad), [mode, list, q, errLoad]);
  // Al hidratar, `view` vale "list" (snapshot del servidor) aunque el navegador guardó "kanban": readView() evita pedir la lista que no se va a ver.
  const stored = readView();
  const listRes = useSwr(listQuery, { enabled: view === "list" && stored === "list" });
  const boardRes = useSwr(boardQuery, { enabled: view === "kanban" && stored === "kanban" });
  const active = view === "list" ? listRes : boardRes;
  // Se guarda lo último recibido (ajuste de estado durante el render, sin efectos).
  if (listRes.data && heldList?.data !== listRes.data) setHeldList({ scope: scopeKey, data: listRes.data });
  if (boardRes.data && heldBoard?.data !== boardRes.data) setHeldBoard({ scope: boardScope, data: boardRes.data });
  const fresh = (view === "list" ? listRes.data : boardRes.data) ?? null;
  if (fresh && meta?.source !== fresh) setMeta({ source: fresh, businessId: fresh.businessId ?? "", canUnify: fresh.canUnify, lists: fresh.lists });

  const data = listRes.data ?? (heldList?.scope === scopeKey ? heldList.data : null);
  const board = boardRes.data ?? (heldBoard?.scope === boardScope ? heldBoard.data : null);
  const loading = view === "list" && !listRes.data;
  const loadFailed = active.error !== null;
  const unifiedForbidden = mode === "unified" && active.error?.status === 403;
  if (unifiedForbidden) setMode("mine"); // el servidor negó el alcance unificado (rol cambiado): vuelve a Mi CRM

  const onKanbanError = useCallback(() => setNotice(t("errSave")), [t]);
  // Cambió algo visible (etapa, lista, notas...): todo lo cacheado queda viejo y lo que está a la vista se revalida ya.
  const reload = useCallback(() => invalidateLeadSuite(), []);

  const kanbanQuery = useMemo(() => ({ mode, list, q }), [mode, list, q]);
  const kanbanColumns: KanbanColumn[] = activeColumns
    ? activeColumns.map((column) => ({ id: column.id, label: columnLabel(column), dot: columnDot(column) }))
    : CRM_STAGES.map((item) => ({ id: item, label: stages(item), dot: STAGE_DOT[item] }));
  const kanbanTotal = board ? kanbanColumns.reduce((sum, item) => sum + (board.columns[item.id]?.totalItems ?? 0), 0) : undefined;
  const canUnify = meta?.canUnify ?? canUnifyCrm(access.role);
  const noBusiness = meta !== null && !meta.businessId;
  const businessName = withMemberBusinesses(businessList?.businesses ?? [], access.memberships).find((item) => item.id === activeBusinessId)?.name ?? "";
  const total = view === "list" ? data?.totalItems : kanbanTotal;
  const items = data?.items ?? [];

  function openContact(contact: CrmContact) { setActiveId(contact.id); }
  function toggleSelected(id: string) {
    setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  /** Cierra la ficha y devuelve el foco a la fila o tarjeta de la que se abrió. */
  function closePanel() {
    const id = activeId;
    setActiveId("");
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-contact-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  }
  function selectList(id: string) { setList(id); if (activeColumns || lists.find((item) => item.id === id)?.columns) setStage(""); setPage(1); setSelected(new Set()); setInfo(""); }
  function listsChanged() { reload(); }

  // Mover la selección (acotada por pedido) a una lista: un POST por tanda de hasta CRM_MOVE_MAX contactos.
  async function moveSelected(target: string) {
    const ids = [...selected];
    setMoving(true); setInfo(""); setNotice("");
    let moved = 0;
    for (let index = 0; index < ids.length; index += CRM_MOVE_MAX) {
      const result = await requestJson<{ moved: number }>("/api/crm/move", { method: "POST", body: JSON.stringify({ ids: ids.slice(index, index + CRM_MOVE_MAX), list: target }) });
      if (!result.ok) { setNotice(t("moveError")); break; }
      moved += result.data.moved;
    }
    setMoving(false);
    if (moved === 0) return;
    setSelected(new Set());
    setInfo(t("moveDone", { count: moved, list: target === CRM_GENERAL_LIST ? t("listGeneral") : lists.find((item) => item.id === target)?.name ?? "" }));
    reload();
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
                <button key={value} type="button" aria-pressed={mode === value} className={SEGMENT(mode === value)} onClick={() => { setMode(value); setList(CRM_GENERAL_LIST); setPage(1); setSelected(new Set()); setActiveId(""); setInfo(""); }}>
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
              <ListFilter size={16} aria-hidden="true" />{t("filter")}{stage ? `: ${kanbanColumns.find((item) => item.id === stage)?.label ?? ""}` : ""}
            </button>
          ) : null}
        </div>
      ) : null}

      {showToolbar && view === "list" && filterOpen ? (
        <div id="crm-filter" role="group" aria-label={t("filterStage")} className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-(color:--muted)">{t("filterStage")}</span>
          {[{ id: "", label: t("filterAll"), dot: "" }, ...kanbanColumns].map(({ id: value, label, dot }) => (
            <button key={value || "all"} type="button" aria-pressed={stage === value} onClick={() => { setStage(value); setPage(1); }} className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold ${stage === value ? "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`}>
              {value ? <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} /> : null}{label}
            </button>
          ))}
        </div>
      ) : null}

      {showToolbar ? (
        <CrmListTabs lists={lists} active={list} onSelect={selectList} onListsChanged={listsChanged} onDeleted={(id) => { if (list === id) selectList(CRM_GENERAL_LIST); }} />
      ) : null}

      {notice ? <div className="mt-4"><ErrorBanner message={notice} onRetry={() => { setNotice(""); reload(); }} /></div> : null}
      {loadFailed && !notice && !noBusiness ? <div className="mt-4"><ErrorBanner message={t("errLoad")} onRetry={() => active.refresh()} /></div> : null}

      {showToolbar ? (
        <div className="mt-4">
          <div className="min-w-0">
            {selected.size > 0 && view === "list" ? (
              <p className="mb-3 flex items-center gap-3 text-sm font-semibold text-(color:--ink)" role="status">
                {t("selected", { count: selected.size })}
                <MoveToListMenu lists={lists} current={list} disabled={moving} onMove={(target) => void moveSelected(target)} />
                <button type="button" className={`${GHOST_BUTTON} min-h-8! px-2! text-xs!`} onClick={() => setSelected(new Set())}><X size={14} aria-hidden="true" />{t("clearSelection")}</button>
              </p>
            ) : null}
            {info ? <p role="status" data-move-info="" className="mb-3 text-sm font-semibold text-(color:--ink)">{info}</p> : null}
            {view === "kanban" ? (
              <CrmKanban query={kanbanQuery} columns={kanbanColumns} byColumn={Boolean(activeColumns)} onManage={activeColumns && activeList && (activeList.mine || canUnify) ? () => setManagingColumns(true) : undefined} board={board} mutate={boardRes.mutate} activeId={activeId} showSeller={mode === "unified"} onOpen={openContact} onError={onKanbanError} onMoved={reload} />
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
          {managingColumns && activeList?.columns ? (
            <CrmColumnsDrawer list={activeList} onClose={() => setManagingColumns(false)} onChanged={reload} />
          ) : null}
          {activeId ? (
            <CrmDrawer key={activeId} label={t("panel.label")} onClose={closePanel}>
              <CrmPanel leadId={activeId} lists={lists} showSeller={mode === "unified"} onChanged={reload} onClose={closePanel} />
            </CrmDrawer>
          ) : null}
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
