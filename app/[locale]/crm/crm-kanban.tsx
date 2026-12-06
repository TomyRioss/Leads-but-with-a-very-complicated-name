"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Settings2 } from "lucide-react";
import type { CrmBoardColumn, CrmContact, CrmPage, CrmStage } from "@/lib/crm";
import { requestJson } from "@/app/workspace/workspace-ui";
import { Avatar, GHOST_BUTTON, TAB_FOCUS, formatRelative } from "./crm-parts";
import { crmUrl, type CrmBoardData, type CrmQueryState } from "./crm-queries";

const BLANK: CrmBoardColumn = { items: [], page: 1, totalPages: 1, totalItems: 0 };

/** Columna a mostrar: `id` = etapa (General y tableros viejos) o id de columna del tablero. */
export type KanbanColumn = { id: string; label: string; dot: string };

type Props = {
  query: CrmQueryState;
  columns: KanbanColumn[];
  /** Tablero con columnas propias: mover manda { column } y "Cargar más" pide ?column= (en vez de la etapa). */
  byColumn: boolean;
  /** Abre "Gestionar columnas" (solo tableros con columnas y con permiso). */
  onManage?: () => void;
  /** Tablero a mostrar (de la caché SWR del padre); null = todavía sin datos de esta lista. */
  board: CrmBoardData | null;
  /** Cambia el tablero cacheado al instante (arrastre optimista, "Cargar más"); la revalidación lo reconcilia. */
  mutate: (update: (data: CrmBoardData) => CrmBoardData) => void;
  activeId: string;
  showSeller: boolean;
  onOpen: (contact: CrmContact) => void;
  onError: () => void;
  /** Cambió la etapa por arrastre: la ficha, la lista y Lead Suite vuelven a pedir sus datos. */
  onMoved: () => void;
};

/** Una columna por etapa; arrastrar una tarjeta a otra columna cambia su etapa (PATCH /api/crm/[id]). */
export function CrmKanban({ query, columns, byColumn, onManage, board, mutate, activeId, showSeller, onOpen, onError, onMoved }: Props) {
  const t = useTranslations("Crm");
  const locale = useLocale();
  const [dragging, setDragging] = useState<{ id: string; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState<ReadonlySet<string>>(new Set());
  const loading = board === null;
  const columnOf = (key: string): CrmBoardColumn => board?.columns[key] ?? BLANK;

  async function loadMore(stage: string) {
    setLoadingMore((current) => new Set(current).add(stage));
    const result = await requestJson<CrmPage>(crmUrl(query, { [byColumn ? "column" : "stage"]: stage, page: String(columnOf(stage).page + 1) }));
    setLoadingMore((current) => { const next = new Set(current); next.delete(stage); return next; });
    if (!result.ok) { onError(); return; }
    mutate((prev) => {
      const column = prev.columns[stage];
      const items = [...column.items, ...result.data.items.filter((item) => !column.items.some((known) => known.id === item.id))];
      return { ...prev, columns: { ...prev.columns, [stage]: { items, page: result.data.page, totalPages: result.data.totalPages, totalItems: result.data.totalItems } } };
    });
  }

  async function drop(to: string) {
    const drag = dragging;
    setDragging(null);
    setOver(null);
    if (!drag || drag.from === to) return;
    const card = columnOf(drag.from).items.find((item) => item.id === drag.id);
    if (!card) return;
    // Optimista: la tarjeta cambia de columna al soltar; si el servidor no lo acepta se avisa y se vuelve a pedir todo.
    mutate((prev) => ({
      ...prev,
      columns: {
        ...prev.columns,
        [drag.from]: { ...prev.columns[drag.from], items: prev.columns[drag.from].items.filter((item) => item.id !== drag.id), totalItems: Math.max(0, prev.columns[drag.from].totalItems - 1) },
        [to]: { ...prev.columns[to], items: [{ ...card, stage: byColumn ? card.stage : (to as CrmStage) }, ...prev.columns[to].items], totalItems: prev.columns[to].totalItems + 1 },
      },
    }));
    const result = await requestJson<{ ok: boolean }>(`/api/crm/${encodeURIComponent(drag.id)}`, { method: "PATCH", body: JSON.stringify(byColumn ? { column: to } : { stage: to }) });
    if (!result.ok) onError();
    onMoved();
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-(color:--muted)">{t("dragHint")}</p>
        {onManage ? <button type="button" data-manage-columns="" className={`${GHOST_BUTTON} min-h-9! px-2.5! text-xs!`} onClick={onManage}><Settings2 size={14} aria-hidden="true" />{t("columnsManage")}</button> : null}
      </div>
      <div className="flex gap-3 overflow-x-auto pb-3" role="list" aria-label={t("viewKanban")}>
        {columns.map(({ id: stage, label, dot }) => {
          const column = columnOf(stage);
          const isOver = over === stage && dragging !== null && dragging.from !== stage;
          return (
            <section
              key={stage}
              role="listitem"
              data-stage-column={stage}
              aria-label={`${label} (${column.totalItems})`}
              onDragOver={(event) => { if (dragging) { event.preventDefault(); setOver(stage); } }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((current) => (current === stage ? null : current)); }}
              onDrop={(event) => { event.preventDefault(); void drop(stage); }}
              className={`flex max-h-[calc(100dvh-18rem)] min-h-64 w-64 shrink-0 flex-col rounded-xl border bg-(--ash-50) ${isOver ? "border-(color:--lime-dark) bg-(--lime)/15" : "border-(color:--line)"}`}
            >
              <header className="flex items-center gap-2 px-3 py-2.5">
                <span aria-hidden="true" className={`size-2.5 rounded-full ${dot}`} />
                <h3 className="min-w-0 flex-1 truncate text-sm font-bold text-(color:--ink)">{label}</h3>
                <span className="rounded-full bg-(--ash-200) px-2 py-0.5 text-xs font-semibold text-(color:--ash-700)" data-column-count="">{column.totalItems}</span>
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
                    {loading ? t("loading") : isOver ? t("columnDrop", { stage: label }) : t("columnEmpty")}
                  </li>
                ) : null}
                {column.page < column.totalPages ? (
                  <li>
                    <button type="button" disabled={loadingMore.has(stage)} className={`${GHOST_BUTTON} w-full`} onClick={() => void loadMore(stage)}>{t("loadMore")}</button>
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
