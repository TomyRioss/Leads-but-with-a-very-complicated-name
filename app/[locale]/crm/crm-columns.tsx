"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronUp, LoaderCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { CRM_COLUMNS_MAX, CRM_COLUMN_LABEL_MAX, type CrmColumn, type CrmList } from "@/lib/crm";
import { PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { CrmDrawer } from "./crm-drawer";
import { FIELD_CLASS, GHOST_BUTTON, TAB_FOCUS, columnDot, useColumnLabel } from "./crm-parts";

const ROW = "flex min-h-14 items-center gap-1 border-b border-(color:--line) px-4 py-2";
const ICON_ACTION = `inline-grid size-10 shrink-0 place-items-center rounded-lg text-(color:--ash-700) hover:bg-(--ash-100) disabled:opacity-40 ${TAB_FOCUS}`;

type Props = { list: CrmList; onClose: () => void; /** Las columnas cambiaron: el tablero y las listas se vuelven a pedir. */ onChanged: () => void };

/** Cajón "Gestionar columnas" de un tablero con columnas: agregar, renombrar (lápiz, Enter guarda, Esc cancela), subir/bajar y quitar. Cada cambio reemplaza el arreglo completo (PATCH /api/crm/lists/<id> { stages }). */
export function CrmColumnsDrawer({ list, onClose, onChanged }: Props) {
  const t = useTranslations("Crm");
  const columnLabel = useColumnLabel();
  const [columns, setColumns] = useState<CrmColumn[]>(list.columns ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState("");
  const full = columns.length >= CRM_COLUMNS_MAX;

  /** Envía el arreglo completo; las columnas nuevas viajan sin id (lo asigna el servidor). Devuelve si se guardó. */
  async function save(next: Array<Partial<CrmColumn> & { label: string }>, removedName = "") {
    if (busy) return false;
    setBusy(true); setError("");
    const result = await requestJson<{ list: CrmList }>(`/api/crm/lists/${encodeURIComponent(list.id)}`, { method: "PATCH", body: JSON.stringify({ stages: next }) });
    setBusy(false);
    if (!result.ok) { setError(result.status === 409 ? t("columnErrorNotEmpty", { name: removedName }) : t("columnErrorGeneric")); return false; }
    setColumns(result.data.list.columns ?? columns);
    onChanged();
    return true;
  }

  async function add() {
    const label = newName.replace(/\s+/g, " ").trim();
    if (!label || label.length > CRM_COLUMN_LABEL_MAX) { setError(t("columnErrorName")); return; }
    if (full) { setError(t("columnErrorLimit")); return; }
    if (await save([...columns, { label }])) setNewName("");
  }

  async function rename(column: CrmColumn) {
    const typed = draft.replace(/\s+/g, " ").trim();
    const label = column.status && typed === columnLabel({ ...column, label: "" }) ? "" : typed; // el nombre por defecto no se fija en un idioma
    if (label.length > CRM_COLUMN_LABEL_MAX || (!label && !column.status)) { setError(t("columnErrorName")); return; }
    if (await save(columns.map((item) => (item.id === column.id ? { ...item, label } : item)))) setEditingId("");
  }

  function move(index: number, by: -1 | 1) {
    const next = [...columns];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    void save(next);
  }

  function remove(column: CrmColumn) {
    if (columns.length <= 1) { setError(t("columnErrorLast")); return; }
    void save(columns.filter((item) => item.id !== column.id), columnLabel(column));
  }

  return (
    <CrmDrawer label={t("columnsManage")} onClose={onClose}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-start gap-3 border-b border-(color:--line) p-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold tracking-tight">{t("columnsTitle")}</h2>
            <p className="mt-1 text-sm text-(color:--muted)">{t("columnsHint", { count: columns.length, max: CRM_COLUMNS_MAX })}</p>
          </div>
          <button type="button" className={ICON_ACTION} aria-label={t("columnsClose")} onClick={(event) => event.currentTarget.closest("dialog")?.close()}><X size={18} aria-hidden="true" /></button>
        </div>

        <form className="flex items-center gap-2 border-b border-(color:--line) p-4" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <input className={`${FIELD_CLASS} min-w-0 flex-1`} value={newName} onChange={(event) => { setNewName(event.target.value); setError(""); }} placeholder={t("columnNew")} aria-label={t("columnName")} maxLength={CRM_COLUMN_LABEL_MAX} disabled={full} />
          <button type="submit" disabled={busy || full} aria-busy={busy || undefined} className={`${PRIMARY_BUTTON} min-h-10! shrink-0`}>
            {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}{t("columnAdd")}
          </button>
        </form>
        {error ? <p role="alert" data-columns-error="" className="mx-4 mt-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">{error}</p> : null}

        <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={t("columnsTitle")}>
          {columns.map((column, index) => {
            const name = columnLabel(column);
            return (
              <li key={column.id} data-manage-column={column.id} className={editingId === column.id ? `${ROW} bg-(--ash-50)` : ROW}>
                <span aria-hidden="true" className={`mr-2 size-2.5 shrink-0 rounded-full ${columnDot(column)}`} />
                {editingId === column.id ? (
                  <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); void rename(column); }}
                    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setEditingId(""); setError(""); } }}>
                    <input className={`${FIELD_CLASS} min-w-0 flex-1`} value={draft} onChange={(event) => { setDraft(event.target.value); setError(""); }} aria-label={t("columnRenameField", { name })} maxLength={CRM_COLUMN_LABEL_MAX} autoFocus onFocus={(event) => event.currentTarget.select()} />
                    <button type="submit" disabled={busy} className={`${PRIMARY_BUTTON} min-h-10! shrink-0`}>{t("columnSave")}</button>
                    <button type="button" className={GHOST_BUTTON} onClick={() => { setEditingId(""); setError(""); }}>{t("columnCancel")}</button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                    <button type="button" className={ICON_ACTION} disabled={busy || index === 0} aria-label={t("columnUpAria", { name })} title={t("columnUpAria", { name })} onClick={() => move(index, -1)}><ChevronUp size={16} aria-hidden="true" /></button>
                    <button type="button" className={ICON_ACTION} disabled={busy || index === columns.length - 1} aria-label={t("columnDownAria", { name })} title={t("columnDownAria", { name })} onClick={() => move(index, 1)}><ChevronDown size={16} aria-hidden="true" /></button>
                    <button type="button" className={ICON_ACTION} disabled={busy} aria-label={t("columnRenameAria", { name })} title={t("columnRenameAria", { name })} onClick={() => { setEditingId(column.id); setDraft(column.label || name); setError(""); }}><Pencil size={16} aria-hidden="true" /></button>
                    <button type="button" className={`${ICON_ACTION} hover:bg-[#fff6f5]! hover:text-[#8a1c12]`} disabled={busy} aria-label={t("columnDeleteAria", { name })} title={t("columnDeleteAria", { name })} onClick={() => remove(column)}><Trash2 size={16} aria-hidden="true" /></button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </CrmDrawer>
  );
}
