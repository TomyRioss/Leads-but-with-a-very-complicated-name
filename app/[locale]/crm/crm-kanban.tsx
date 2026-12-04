"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CRM_STAGES, type CrmContact, type CrmPage, type CrmStage } from "@/lib/crm";
import { requestJson } from "@/app/workspace/workspace-ui";
import { Avatar, GHOST_BUTTON, STAGE_DOT, TAB_FOCUS, formatRelative } from "./crm-parts";

export type CrmQueryState = { mode: string; list: string; q: string };
type Column = { items: CrmContact[]; total: number; page: number; totalPages: number; loading: boolean; failed: boolean };
type Columns = Record<CrmStage, Column>;
/** Columnas con la clave (modo|lista|búsqueda) con la que se pidieron; el alcance (modo|lista) permite conservarlas mientras se teclea. */
type Board = { key: string; scope: string; columns: Columns };
const CACHE_MAX = 20;

const blank = (): Column => ({ items: [], total: 0, page: 0, totalPages: 1, loading: true, failed: false });
const initial = (): Columns => Object.fromEntries(CRM_STAGES.map((stage) => [stage, blank()])) as Columns;
const EMPTY_COLUMNS = initial();

export const crmUrl = (query: CrmQueryState, extra: Record<string, string>) => {
  const params = new URLSearchParams({ mode: query.mode, ...(query.list ? { list: query.list } : {}), ...(query.q ? { q: query.q } : {}), ...extra });
  return `/api/crm?${params}`;
};

type Props = {
  /** Identifica la consulta (modo|lista|búsqueda): solo se muestran columnas pedidas con esta misma clave. */
  queryKey: string;
  query: CrmQueryState;
  reloadKey: number;
  activeId: string;
  showSeller: boolean;
  onOpen: (contact: CrmContact) => void;
  onError: () => void;
  onLoaded: (total: number) => void;
  /** Cambió la etapa por arrastre: la ficha y la lista vuelven a pedir sus datos. */
  onMoved: () => void;
};

/** Una columna por etapa; arrastrar una tarjeta a otra columna cambia su etapa (PATCH /api/crm/[id]). */
export function CrmKanban({ queryKey, query, reloadKey, activeId, showSeller, onOpen, onError, onLoaded, onMoved }: Props) {
  const t = useTranslations("Crm");
  const stagesT = useTranslations("Crm.stages");
  const locale = useLocale();
  const scope = `${query.mode}|${query.list}`;
  const [board, setBoard] = useState<Board>(() => ({ key: queryKey, scope, columns: initial() }));
  const [cache] = useState(() => new Map<string, Columns>());
  // Nunca columnas de otra lista: la misma clave, su caché, o (solo al teclear dentro de la misma lista) las anteriores; si no, vacías y cargando.
  const columns = board.key === queryKey ? board.columns : cache.get(queryKey) ?? (board.scope === scope ? board.columns : EMPTY_COLUMNS);
  const [dragging, setDragging] = useState<{ id: string; from: CrmStage } | null>(null);
  const [over, setOver] = useState<CrmStage | null>(null);
  const requestId = useRef(0);

  const loadColumn = useCallback(async (stage: CrmStage, page: number, append: boolean, token: number) => {
    const result = await requestJson<CrmPage>(crmUrl(query, { stage, page: String(page) }));
    if (token !== requestId.current) return null;
    setBoard((prev) => {
      // Si el tablero aún es de otra consulta, se parte de la caché de esta o de columnas vacías (las de otra lista no se reutilizan).
      const base = prev.key === queryKey ? prev.columns : cache.get(queryKey) ?? (prev.scope === scope ? prev.columns : initial());
      const column = base[stage];
      if (!result.ok) return { key: queryKey, scope, columns: { ...base, [stage]: { ...column, loading: false, failed: true } } };
      const items = append ? [...column.items, ...result.data.items.filter((item) => !column.items.some((known) => known.id === item.id))] : result.data.items;
      return { key: queryKey, scope, columns: { ...base, [stage]: { items, total: result.data.totalItems, page: result.data.page, totalPages: result.data.totalPages, loading: false, failed: false } } };
    });
    return result.ok ? result.data.totalItems : null;
  }, [query, queryKey, scope, cache]);

  // Tablero completo cargado: queda en caché para que volver a esa lista muestre sus datos al instante (se revalida igual).
  useEffect(() => {
    if (CRM_STAGES.some((stage) => board.columns[stage].loading)) return;
    cache.delete(board.key);
    cache.set(board.key, board.columns);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  }, [board, cache]);

  const patchColumns = (change: (current: Columns) => Columns) => setBoard((prev) => ({ key: queryKey, scope, columns: change(prev.key === queryKey ? prev.columns : columns) }));

  useEffect(() => {
    const token = ++requestId.current;
    void Promise.all(CRM_STAGES.map((stage) => loadColumn(stage, 1, false, token))).then((totals) => {
      if (token !== requestId.current) return;
      if (totals.some((total) => total === null)) onError();
      onLoaded(totals.reduce<number>((sum, total) => sum + (total ?? 0), 0));
    });
  }, [loadColumn, reloadKey, onError, onLoaded]);

  async function drop(to: CrmStage) {
    const drag = dragging;
    setDragging(null);
    setOver(null);
    if (!drag || drag.from === to) return;
    const card = columns[drag.from].items.find((item) => item.id === drag.id);
    if (!card) return;
    // Optimista: la tarjeta cambia de columna al soltar; si el servidor no lo acepta se vuelve a pedir todo.
    patchColumns((current) => ({
      ...current,
      [drag.from]: { ...current[drag.from], items: current[drag.from].items.filter((item) => item.id !== drag.id), total: Math.max(0, current[drag.from].total - 1) },
      [to]: { ...current[to], items: [{ ...card, stage: to }, ...current[to].items], total: current[to].total + 1 },
    }));
    const result = await requestJson<{ ok: boolean }>(`/api/crm/${encodeURIComponent(drag.id)}`, { method: "PATCH", body: JSON.stringify({ stage: to }) });
    if (!result.ok) onError();
    onMoved();
  }

  return (
    <div>
      <p className="mb-2 text-xs text-(color:--muted)">{t("dragHint")}</p>
      <div className="flex gap-3 overflow-x-auto pb-3" role="list" aria-label={t("viewKanban")}>
        {CRM_STAGES.map((stage) => {
          const column = columns[stage];
          const isOver = over === stage && dragging !== null && dragging.from !== stage;
          return (
            <section
              key={stage}
              role="listitem"
              data-stage-column={stage}
              aria-label={`${stagesT(stage)} (${column.total})`}
              onDragOver={(event) => { if (dragging) { event.preventDefault(); setOver(stage); } }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((current) => (current === stage ? null : current)); }}
              onDrop={(event) => { event.preventDefault(); void drop(stage); }}
              className={`flex max-h-[calc(100dvh-18rem)] min-h-64 w-64 shrink-0 flex-col rounded-xl border bg-(--ash-50) ${isOver ? "border-(color:--lime-dark) bg-(--lime)/15" : "border-(color:--line)"}`}
            >
              <header className="flex items-center gap-2 px-3 py-2.5">
                <span aria-hidden="true" className={`size-2.5 rounded-full ${STAGE_DOT[stage]}`} />
                <h3 className="min-w-0 flex-1 truncate text-sm font-bold text-(color:--ink)">{stagesT(stage)}</h3>
                <span className="rounded-full bg-(--ash-200) px-2 py-0.5 text-xs font-semibold text-(color:--ash-700)" data-column-count="">{column.total}</span>
              </header>
              <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {column.items.map((item) => {
                  const label = item.name || item.phone || t("noName");
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        draggable
                        data-contact-id={item.id}
                        aria-pressed={item.id === activeId}
                        onDragStart={(event) => { event.dataTransfer.setData("text/plain", item.id); event.dataTransfer.effectAllowed = "move"; setDragging({ id: item.id, from: stage }); }}
                        onDragEnd={() => { setDragging(null); setOver(null); }}
                        onClick={() => onOpen(item)}
                        className={`flex w-full cursor-grab items-start gap-2.5 rounded-lg border bg-(--paper) p-2.5 text-left hover:border-(color:--ash-400) active:cursor-grabbing ${item.id === activeId ? "border-(color:--lime-dark) bg-(--lime)/20" : "border-(color:--line)"} ${dragging?.id === item.id ? "opacity-50" : ""} ${TAB_FOCUS}`}
                      >
                        <Avatar name={label} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-(color:--ink)">{item.phone || t("noPhone")}</span>
                          <span className="block truncate text-xs text-(color:--muted)">{item.name || t("noName")}</span>
                          <span className="mt-1 block truncate text-xs text-(color:--ash-600)">
                            {formatRelative(item.lastActivityAt, locale, t("noActivity"))}{showSeller && item.sellerName ? ` · ${item.sellerName}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
                {!column.items.length ? (
                  <li className="grid flex-1 place-items-center rounded-lg border border-dashed border-(color:--ash-300) px-2 py-6 text-center text-xs text-(color:--muted)">
                    {column.loading ? t("loading") : isOver ? t("columnDrop", { stage: stagesT(stage) }) : t("columnEmpty")}
                  </li>
                ) : null}
                {column.page < column.totalPages ? (
                  <li>
                    <button type="button" disabled={column.loading} className={`${GHOST_BUTTON} w-full`} onClick={() => { const token = requestId.current; patchColumns((current) => ({ ...current, [stage]: { ...current[stage], loading: true } })); void loadColumn(stage, column.page + 1, true, token); }}>{t("loadMore")}</button>
                  </li>
                ) : null}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
