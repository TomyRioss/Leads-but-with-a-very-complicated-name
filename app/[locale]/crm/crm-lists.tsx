"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, EllipsisVertical, FolderInput, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { CRM_GENERAL_LIST, CRM_LISTS_MAX, CRM_LIST_NAME_MAX, parseCrmListName, type CrmList } from "@/lib/crm";
import { Popover, usePopover } from "@/app/ui/popover";
import { DIALOG, useModalDialog } from "@/app/ui/use-modal-dialog";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { FIELD_CLASS, GHOST_BUTTON, TAB_FOCUS } from "./crm-parts";

const LIST_TAB = (on: boolean) => `min-h-10 shrink-0 rounded-lg border px-3.5 text-sm font-semibold ${on ? "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)" : "border-(color:--line) bg-(--paper) text-(color:--ash-700) hover:bg-(--ash-50)"} ${TAB_FOCUS}`;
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

/** Pestañas de listas: General (fija) + listas propias con menú "⋯" (renombrar, eliminar) y "+" para crear. */
export function CrmListTabs({ lists, active, onSelect, onListsChanged, onDeleted }: Props) {
  const t = useTranslations("Crm");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [deleting, setDeleting] = useState<CrmList | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const full = lists.filter((item) => item.mine).length >= CRM_LISTS_MAX;

  function startCreate() { setCreating((open) => !open); setEditingId(""); setName(""); setError(""); }
  function startRename(item: CrmList) { setEditingId(item.id); setCreating(false); setName(item.name); setError(""); }
  function cancel() { setCreating(false); setEditingId(""); setError(""); }

  async function submit() {
    const editing = lists.find((item) => item.id === editingId);
    const checked = validateListName(name, lists, editing?.id);
    if ("error" in checked) { setError(t(checked.error)); return; }
    if (editing && checked.name === editing.name) { cancel(); return; }
    setError("");
    const result = editing
      ? await requestJson<{ list: CrmList }>(`/api/crm/lists/${encodeURIComponent(editing.id)}`, { method: "PATCH", body: JSON.stringify({ name: checked.name }) })
      : await requestJson<{ list: CrmList }>("/api/crm/lists", { method: "POST", body: JSON.stringify({ name: checked.name }) });
    if (!result.ok) { setError(result.status === 409 ? t("listErrorLimit") : result.status === 400 ? t("listErrorDuplicate") : t("listErrorGeneric")); return; }
    cancel();
    setName("");
    if (!editing) onSelect(result.data.list.id);
    onListsChanged();
  }

  const form = (label: string, submitLabel: string) => (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); cancel(); } }}>
      <input className={`${FIELD_CLASS} w-52!`} value={name} onChange={(event) => { setName(event.target.value); setError(""); }} placeholder={t("listNamePlaceholder")} aria-label={label} aria-invalid={error ? true : undefined} maxLength={CRM_LIST_NAME_MAX} autoFocus onFocus={(event) => event.currentTarget.select()} />
      <button type="submit" className={`${PRIMARY_BUTTON} min-h-10!`}>{submitLabel}</button>
      <button type="button" className={GHOST_BUTTON} onClick={cancel}>{t("listCancel")}</button>
      {error ? <span role="alert" className="text-xs text-[#8a1c12]">{error}</span> : null}
    </form>
  );

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t("listsLabel")} className="flex min-w-0 flex-wrap items-center gap-2">
          <button type="button" role="tab" aria-selected={active === CRM_GENERAL_LIST} className={LIST_TAB(active === CRM_GENERAL_LIST)} onClick={() => { onSelect(CRM_GENERAL_LIST); cancel(); }}>{t("listGeneral")}</button>
          {lists.map((item) => (
            editingId === item.id ? (
              <div key={item.id}>{form(t("listRenameField", { name: item.name }), t("listRenameSave"))}</div>
            ) : (
              <ListTab key={item.id} item={item} active={active === item.id} onSelect={() => { onSelect(item.id); cancel(); }} onRename={() => startRename(item)} onDelete={() => setDeleting(item)} />
            )
          ))}
          <button type="button" aria-label={t("listAdd")} title={t("listAdd")} disabled={full} className={`${GHOST_BUTTON} size-10 px-0!`} onClick={startCreate}><Plus size={16} aria-hidden="true" /></button>
        </div>
        {creating ? form(t("listNamePlaceholder"), t("listCreate")) : null}
        {!creating && !editingId && error ? <span role="alert" className="text-xs text-[#8a1c12]">{error}</span> : null}
      </div>
      {deleting ? <DeleteListDialog key={deleting.id} list={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); onDeleted(deleting.id); onListsChanged(); }} /> : null}
    </>
  );
}

/** Pestaña de una lista propia: "⋯" aparece al pasar el mouse o con foco, y siempre en pantallas táctiles. Doble clic = renombrar. */
function ListTab({ item, active, onSelect, onRename, onDelete }: { item: CrmList; active: boolean; onSelect: () => void; onRename: () => void; onDelete: () => void }) {
  const t = useTranslations("Crm");
  const menu = usePopover({ menu: true });
  const label = t("listMenu", { name: item.name });
  const run = (action: () => void) => { menu.close(); action(); };
  return (
    <div role="presentation" data-list-tab={item.id} className="group relative inline-flex max-w-56">
      <button type="button" role="tab" aria-selected={active} className={`${LIST_TAB(active)} min-w-0 truncate pr-9`} onClick={onSelect} onDoubleClick={onRename}>{item.name}</button>
      <button {...menu.triggerProps} type="button" aria-haspopup="menu" aria-label={label} title={label} data-list-menu=""
        className={`absolute top-1/2 right-1 grid size-8 -translate-y-1/2 place-items-center rounded-md text-(color:--ash-700) opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 aria-expanded:opacity-100 hover:bg-(--ink)/10 ${TAB_FOCUS}`}>
        <EllipsisVertical size={16} aria-hidden="true" />
      </button>
      <Popover {...menu.popoverProps} role="menu" aria-label={label} placement="bottom-end" className={MENU_SURFACE}>
        <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => run(onRename)}><Pencil size={16} aria-hidden="true" />{t("listRename")}</button>
        <button type="button" role="menuitem" className={`${MENU_ITEM} text-[#8a1c12] hover:bg-[#fff6f5]`} onClick={() => run(onDelete)}><Trash2 size={16} aria-hidden="true" />{t("listDelete")}</button>
      </Popover>
    </div>
  );
}

/** Confirmación de "Eliminar lista": DELETE /api/crm/lists/<id>; sus contactos vuelven a General. */
function DeleteListDialog({ list, onClose, onDeleted }: { list: CrmList; onClose: () => void; onDeleted: () => void }) {
  const t = useTranslations("Crm");
  const id = useId();
  const dialogRef = useModalDialog(onClose);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    if (busy) return;
    setBusy(true); setError("");
    const result = await requestJson<{ ok: boolean }>(`/api/crm/lists/${encodeURIComponent(list.id)}`, { method: "DELETE" });
    setBusy(false);
    if (result.ok) onDeleted(); else setError(t("listErrorGeneric"));
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={DIALOG} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <div className="grid grid-cols-1 gap-4 p-5 sm:p-6">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight wrap-anywhere">{t("listDeleteTitle", { name: list.name })}</h2>
        <p id={`${id}-text`} className="text-sm leading-relaxed text-(color:--ash-800)">{t("listDeleteText")}</p>
        {error ? <p role="alert" className="rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={busy} autoFocus onClick={() => dialogRef.current?.close()}>{t("listCancel")}</button>
          <button type="button" className={DANGER_BUTTON} disabled={busy} aria-busy={busy || undefined} onClick={() => void confirm()}>
            {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}{t("listDeleteConfirm")}
          </button>
        </div>
      </div>
    </dialog>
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
