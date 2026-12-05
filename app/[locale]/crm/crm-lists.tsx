"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, FolderInput, LoaderCircle, Lock, Pencil, Plus, Settings2, Trash2, X } from "lucide-react";
import { CRM_GENERAL_LIST, CRM_LISTS_MAX, CRM_LIST_NAME_MAX, parseCrmListName, type CrmList } from "@/lib/crm";
import { Popover, usePopover } from "@/app/ui/popover";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { CrmDrawer } from "./crm-drawer";
import { FIELD_CLASS, GHOST_BUTTON, TAB_FOCUS } from "./crm-parts";

const LIST_TAB = (on: boolean) => `min-h-10 min-w-0 shrink-0 rounded-lg border px-3.5 text-sm font-semibold ${on ? "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`;
const MENU_ITEM = `flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium text-(color:--ink) hover:bg-(--ash-50) disabled:cursor-default disabled:opacity-60 ${TAB_FOCUS}`;
const MENU_SURFACE = "min-w-52 rounded-xl border border-(color:--line) bg-(--paper) p-1 shadow-[0_18px_40px_-20px_rgb(23_25_24/0.35)]";
const DANGER_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#8a1c12] px-5 text-sm font-semibold text-(color:--paper) hover:bg-[#6f160e] disabled:cursor-not-allowed disabled:opacity-60 ${TAB_FOCUS}`;

type NameError = "listErrorEmpty" | "listErrorName" | "listErrorDuplicate";
/** Mismas reglas que el servidor: no vacío, hasta 40 caracteres, distinto de "General" y sin repetir entre las listas propias. */
export function validateListName(raw: string, lists: CrmList[], selfId = ""): { name: string } | { error: NameError } {
  if (!raw.trim()) return { error: "listErrorEmpty" };
  const name = parseCrmListName(raw);
  if (!name) return { error: "listErrorName" };
  if (lists.some((item) => item.mine && item.id !== selfId && item.name.toLowerCase() === name.toLowerCase())) return { error: "listErrorDuplicate" };
  return { name };
}

type Props = {
  lists: CrmList[];
  active: string;
  onSelect: (id: string) => void;
  /** Las listas cambiaron (crear, renombrar, borrar): se vuelven a pedir. */
  onListsChanged: () => void;
  /** Se borró una lista: los contactos volvieron a General. */
  onDeleted: (id: string) => void;
};

/** Pestañas de listas (General + propias, solo nombre), "+" para crear y "Administrar listas" (cajón con renombrar y eliminar). */
export function CrmListTabs({ lists, active, onSelect, onListsChanged, onDeleted }: Props) {
  const t = useTranslations("Crm");
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const full = lists.filter((item) => item.mine).length >= CRM_LISTS_MAX;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t("listsLabel")} className="flex min-w-0 flex-wrap items-center gap-2">
          <button type="button" role="tab" aria-selected={active === CRM_GENERAL_LIST} className={LIST_TAB(active === CRM_GENERAL_LIST)} onClick={() => { onSelect(CRM_GENERAL_LIST); setCreating(false); }}>{t("listGeneral")}</button>
          {lists.map((item) => (
            <button key={item.id} type="button" role="tab" data-list-tab={item.id} aria-selected={active === item.id} className={`${LIST_TAB(active === item.id)} max-w-56 truncate`} onClick={() => { onSelect(item.id); setCreating(false); }}>{item.name}</button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={t("listAdd")} title={t("listAdd")} aria-expanded={creating} disabled={full} className={`${GHOST_BUTTON} size-10 px-0!`} onClick={() => setCreating((open) => !open)}><Plus size={16} aria-hidden="true" /></button>
          <button type="button" aria-label={t("listManage")} title={t("listManage")} data-manage-lists="" className={`${GHOST_BUTTON} size-10 border-transparent! bg-transparent! px-0! text-(color:--ash-700)! hover:bg-(--ash-100)!`} onClick={() => { setManaging(true); setCreating(false); }}><Settings2 size={16} aria-hidden="true" /></button>
        </div>
        {creating ? (
          <NameForm label={t("listNamePlaceholder")} submitLabel={t("listCreate")} lists={lists} onCancel={() => setCreating(false)}
            onSaved={(list) => { setCreating(false); onSelect(list.id); onListsChanged(); }} />
        ) : null}
      </div>
      {managing ? <ManageListsDrawer lists={lists} onClose={() => setManaging(false)} onListsChanged={onListsChanged} onDeleted={onDeleted} /> : null}
    </>
  );
}

type SaveResult = { ok: true; list: CrmList } | { ok: false; error: string };

/** Crea (POST /api/crm/lists) o renombra (PATCH /api/crm/lists/<id>) con las validaciones del servidor. */
async function saveListName(t: ReturnType<typeof useTranslations>, raw: string, lists: CrmList[], editing?: CrmList): Promise<SaveResult> {
  const checked = validateListName(raw, lists, editing?.id);
  if ("error" in checked) return { ok: false, error: t(checked.error) };
  if (editing && checked.name === editing.name) return { ok: true, list: editing };
  const result = editing
    ? await requestJson<{ list: CrmList }>(`/api/crm/lists/${encodeURIComponent(editing.id)}`, { method: "PATCH", body: JSON.stringify({ name: checked.name }) })
    : await requestJson<{ list: CrmList }>("/api/crm/lists", { method: "POST", body: JSON.stringify({ name: checked.name }) });
  if (!result.ok) return { ok: false, error: result.status === 409 ? t("listErrorLimit") : result.status === 400 ? t("listErrorDuplicate") : t("listErrorGeneric") };
  return { ok: true, list: result.data.list };
}

/** Campo de nombre + botón (crear o guardar): Enter envía, Esc cancela. */
function NameForm({ label, submitLabel, lists, editing, initial = "", compact, onCancel, onSaved }: { label: string; submitLabel: string; lists: CrmList[]; editing?: CrmList; initial?: string; compact?: boolean; onCancel?: () => void; onSaved: (list: CrmList) => void }) {
  const t = useTranslations("Crm");
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    const result = await saveListName(t, name, lists, editing);
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setError("");
    if (!editing) setName("");
    onSaved(result.list);
  }

  return (
    <form className={compact ? "grid gap-2" : "flex flex-wrap items-center gap-2"} onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onKeyDown={(event) => { if (event.key === "Escape" && onCancel) { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
      <div className="flex items-center gap-2">
        <input className={`${FIELD_CLASS} ${compact ? "min-w-0 flex-1" : "w-52!"}`} value={name} onChange={(event) => { setName(event.target.value); setError(""); }} placeholder={t("listNamePlaceholder")} aria-label={label} aria-invalid={error ? true : undefined} maxLength={CRM_LIST_NAME_MAX} autoFocus={!compact || !!editing} onFocus={(event) => event.currentTarget.select()} />
        <button type="submit" disabled={busy} aria-busy={busy || undefined} className={`${PRIMARY_BUTTON} min-h-10! shrink-0`}>{submitLabel}</button>
        {onCancel && !compact ? <button type="button" className={GHOST_BUTTON} onClick={onCancel}>{t("listCancel")}</button> : null}
      </div>
      {error ? <span role="alert" className="text-xs text-[#8a1c12]">{error}</span> : null}
    </form>
  );
}

const ROW = "flex min-h-14 items-center gap-2 border-b border-(color:--line) px-4 py-2";
const ICON_ACTION = `inline-grid size-10 shrink-0 place-items-center rounded-lg text-(color:--ash-700) hover:bg-(--ash-100) disabled:opacity-50 ${TAB_FOCUS}`;

/** Cajón "Administrar listas": crear, renombrar (lápiz > campo, Enter guarda, Esc cancela) y eliminar (confirmación en la fila). General es fija. */
function ManageListsDrawer({ lists, onClose, onListsChanged, onDeleted }: { lists: CrmList[]; onClose: () => void; onListsChanged: () => void; onDeleted: (id: string) => void }) {
  const t = useTranslations("Crm");
  const [editingId, setEditingId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const mine = lists.filter((item) => item.mine).length;

  async function confirmDelete(list: CrmList) {
    if (busy) return;
    setBusy(true); setDeleteError("");
    const result = await requestJson<{ ok: boolean }>(`/api/crm/lists/${encodeURIComponent(list.id)}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) { setDeleteError(t("listErrorGeneric")); return; }
    setDeletingId("");
    onDeleted(list.id);
    onListsChanged();
  }

  return (
    <CrmDrawer label={t("listManage")} onClose={onClose}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-start gap-3 border-b border-(color:--line) p-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold tracking-tight">{t("listManage")}</h2>
            <p className="mt-1 text-sm text-(color:--muted)">{t("listManageHint", { count: mine, max: CRM_LISTS_MAX })}</p>
          </div>
          <button type="button" className={ICON_ACTION} aria-label={t("listClose")} onClick={(event) => event.currentTarget.closest("dialog")?.close()}><X size={18} aria-hidden="true" /></button>
        </div>

        <div className="border-b border-(color:--line) p-4">
          {mine >= CRM_LISTS_MAX ? (
            <p className="text-sm text-(color:--muted)">{t("listErrorLimit")}</p>
          ) : (
            <NameForm compact label={t("listNew")} submitLabel={t("listCreate")} lists={lists} onSaved={() => onListsChanged()} />
          )}
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={t("listsLabel")}>
          <li className={ROW}>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t("listGeneral")}</span>
            <span className="inline-flex items-center gap-1.5 text-xs text-(color:--muted)"><Lock size={14} aria-hidden="true" />{t("listFixed")}</span>
          </li>
          {lists.map((item) => (
            <li key={item.id} data-manage-list={item.id} className={deletingId === item.id || editingId === item.id ? `${ROW} bg-(--ash-50)` : ROW}>
              {editingId === item.id ? (
                <div className="min-w-0 flex-1">
                  <NameForm compact editing={item} initial={item.name} label={t("listRenameField", { name: item.name })} submitLabel={t("listRenameSave")} lists={lists} onCancel={() => setEditingId("")} onSaved={() => { setEditingId(""); onListsChanged(); }} />
                </div>
              ) : deletingId === item.id ? (
                <div className="grid min-w-0 flex-1 gap-2 py-1">
                  <p className="text-sm font-semibold wrap-anywhere">{t("listDeleteTitle", { name: item.name })}</p>
                  <p className="text-sm text-(color:--ash-800)">{t("listDeleteText")}</p>
                  {deleteError ? <p role="alert" className="text-xs text-[#8a1c12]">{deleteError}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={SECONDARY_BUTTON} disabled={busy} autoFocus onClick={() => { setDeletingId(""); setDeleteError(""); }}>{t("listCancel")}</button>
                    <button type="button" className={DANGER_BUTTON} disabled={busy} aria-busy={busy || undefined} onClick={() => void confirmDelete(item)}>
                      {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}{t("listDeleteConfirm")}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
                  {item.mine ? (
                    <>
                      <button type="button" className={ICON_ACTION} aria-label={t("listRenameAria", { name: item.name })} title={t("listRenameAria", { name: item.name })} onClick={() => { setEditingId(item.id); setDeletingId(""); }}><Pencil size={16} aria-hidden="true" /></button>
                      <button type="button" className={`${ICON_ACTION} hover:bg-[#fff6f5]! hover:text-[#8a1c12]`} aria-label={t("listDeleteAria", { name: item.name })} title={t("listDeleteAria", { name: item.name })} onClick={() => { setDeletingId(item.id); setEditingId(""); setDeleteError(""); }}><Trash2 size={16} aria-hidden="true" /></button>
                    </>
                  ) : <span className="text-xs text-(color:--muted)">{t("listShared")}</span>}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </CrmDrawer>
  );
}

/** Acción masiva de la selección: menú con General y las listas disponibles. */
export function MoveToListMenu({ lists, current, disabled, onMove }: { lists: CrmList[]; current: string; disabled: boolean; onMove: (listId: string) => void }) {
  const t = useTranslations("Crm");
  const menu = usePopover({ menu: true });
  const options = [{ id: CRM_GENERAL_LIST, name: t("listGeneral") }, ...lists];
  return (
    <>
      <button {...menu.triggerProps} type="button" aria-haspopup="menu" disabled={disabled} data-move-to-list="" className={`${GHOST_BUTTON} min-h-8! px-2! text-xs!`}>
        {disabled ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <FolderInput size={14} aria-hidden="true" />}{t("moveToList")}
      </button>
      <Popover {...menu.popoverProps} role="menu" aria-label={t("moveMenu")} placement="bottom-start" className={MENU_SURFACE}>
        {options.map((option) => (
          <button key={option.id} type="button" role="menuitem" disabled={option.id === current} className={MENU_ITEM} onClick={() => { menu.close(); onMove(option.id); }}>
            <span className="min-w-0 flex-1 truncate">{option.name}</span>
            {option.id === current ? <Check size={16} aria-hidden="true" /> : null}
          </button>
        ))}
      </Popover>
    </>
  );
}
