"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Copy, MessageCircle, Phone, Plus, Trash2, X } from "lucide-react";
import { CRM_FIELDS_MAX, CRM_GENERAL_LIST, CRM_NOTE_MAX, CRM_STAGES, parseCrmFields, type CrmCustomField, type CrmDetail, type CrmList, type CrmNote } from "@/lib/crm";
import { getWhatsAppNumber } from "@/app/whatsapp-contact";
import { useSwr } from "@/lib/client/use-swr";
import { PRIMARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { crmDetailQuery, invalidateCrmDetail } from "./crm-queries";
import { Avatar, FIELD_CLASS, GHOST_BUTTON, ICON_BUTTON, StageBadge, TAB_FOCUS, formatDateTime, useColumnLabel } from "./crm-parts";

type Tab = "info" | "activity" | "notes";
const TABS: Tab[] = ["info", "activity", "notes"];
const tabKey = { info: "tabInfo", activity: "tabActivity", notes: "tabNotes" } as const;
const ACTION = `inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-(color:--line) bg-(--paper) px-3 text-sm font-semibold text-(color:--ink) hover:bg-(--ash-50) ${TAB_FOCUS}`;
const ACTION_OFF = "inline-flex min-h-10 flex-1 cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-(color:--line) bg-(--ash-50) px-3 text-sm font-semibold text-(color:--ash-500)";

type Props = {
  leadId: string;
  lists: CrmList[];
  showSeller: boolean;
  /** Cambió algo que se ve en la lista o el kanban (etapa, lista): se vuelven a pedir. */
  onChanged: () => void;
  onClose: () => void;
};

/** Ficha del contacto (dentro del cajón lateral CrmDrawer): acciones, etapa y pestañas Información / Actividad / Notas (GET/PATCH /api/crm/[id]). */
export function CrmPanel({ leadId, lists, showSeller, onChanged, onClose }: Props) {
  const t = useTranslations("Crm.panel");
  const root = useTranslations("Crm");
  const stages = useTranslations("Crm.stages");
  const columnLabel = useColumnLabel();
  const locale = useLocale();
  const baseId = useId();
  // Ficha cacheada (SWR): reabrir un contacto ya visto se pinta al instante y se revalida en segundo plano.
  const query = useMemo(() => crmDetailQuery(leadId, "error"), [leadId]);
  const { data: detail, error: loadError } = useSwr(query);
  const state = detail ? "ready" : loadError ? "error" : "loading";
  const [tab, setTab] = useState<Tab>("info");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { closeRef.current?.focus({ preventScroll: true }); }, [leadId]);

  async function patch(body: Record<string, unknown>) {
    setError("");
    const result = await requestJson<{ ok: boolean }>(`/api/crm/${encodeURIComponent(leadId)}`, { method: "PATCH", body: JSON.stringify(body) });
    if (!result.ok) { setError(root("errSave")); return false; }
    invalidateCrmDetail();
    onChanged();
    return true;
  }

  async function copyId() {
    try { await navigator.clipboard.writeText(leadId); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* portapapeles bloqueado */ }
  }

  const contact = detail?.contact;
  // Tablero con columnas propias: la etapa se elige entre ellas (la actual es la columna propia, la de su etapa o, si ninguna, la primera: igual que el kanban).
  const columns = contact ? lists.find((item) => item.id === contact.listId)?.columns ?? null : null;
  const column = contact && columns ? columns.find((item) => item.id === contact.columnId) ?? columns.find((item) => item.status === contact.stage) ?? columns[0] : null;
  const title = contact ? contact.name || contact.phone || root("noName") : "";
  const whatsapp = contact ? getWhatsAppNumber(contact.phone) : null;
  const tabIds = (tabName: Tab) => ({ tab: `${baseId}-tab-${tabName}`, panel: `${baseId}-panel-${tabName}` });

  return (
    <aside aria-label={t("label")} data-crm-panel="" className="flex h-full flex-col overflow-hidden bg-(--paper)">
      <div className="flex items-start gap-3 border-b border-(color:--line) p-4">
        {contact ? <Avatar name={title} size="lg" /> : <span className="size-14 shrink-0 rounded-full bg-(--ash-100)" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          {contact ? (
            <>
              <h2 className="truncate text-lg font-bold tracking-tight text-(color:--ink)">{title}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StageBadge stage={column?.status ?? contact.stage} label={column ? columnLabel(column) : undefined} />
                <label className="sr-only" htmlFor={`${baseId}-stage`}>{t("stage")}</label>
                <select id={`${baseId}-stage`} value={column?.id ?? contact.stage} onChange={(event) => void patch(columns ? { column: event.target.value } : { stage: event.target.value })} className={`min-h-8 rounded-md border border-(color:--line) bg-(--paper) px-1.5 text-xs font-semibold text-(color:--ink) ${TAB_FOCUS}`}>
                  {columns ? columns.map((item) => <option key={item.id} value={item.id}>{columnLabel(item)}</option>) : CRM_STAGES.map((stage) => <option key={stage} value={stage}>{stages(stage)}</option>)}
                </select>
              </div>
              {contact.phone ? <p className="mt-1 truncate text-sm text-(color:--muted)">{contact.phone}</p> : null}
            </>
          ) : <p className="text-sm text-(color:--muted)" role="status">{state === "error" ? t("error") : t("loading")}</p>}
        </div>
        <button ref={closeRef} type="button" className={ICON_BUTTON} aria-label={t("close")} onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </div>

      {contact ? (
        <div className="flex gap-2 border-b border-(color:--line) p-3">
          {contact.phone ? <a className={ACTION} href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}><Phone size={16} aria-hidden="true" />{t("call")}</a> : <span className={ACTION_OFF} aria-disabled="true"><Phone size={16} aria-hidden="true" />{t("call")}</span>}
          {whatsapp ? <a className={ACTION} href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />{t("whatsapp")}</a> : <span className={ACTION_OFF} aria-disabled="true"><MessageCircle size={16} aria-hidden="true" />{t("whatsapp")}</span>}
        </div>
      ) : null}

      {detail ? (
        <>
          <dl className="grid grid-cols-4 gap-1 border-b border-(color:--line) px-3 py-2.5 text-center">
            {([["counterActivity", detail.counters.activity], ["counterMessages", detail.counters.messages], ["counterCalls", detail.counters.calls], ["counterNotes", detail.counters.notes]] as const).map(([key, value]) => (
              <div key={key} className="min-w-0">
                <dd className="text-lg leading-tight font-bold text-(color:--ink)" data-counter={key}>{value}</dd>
                <dt className="truncate text-[11px] text-(color:--muted)">{t(key)}</dt>
              </div>
            ))}
          </dl>
          <div role="tablist" aria-label={t("tabs")} className="flex gap-1 border-b border-(color:--line) px-3 pt-2">
            {TABS.map((name) => (
              <button key={name} type="button" role="tab" id={tabIds(name).tab} aria-selected={tab === name} aria-controls={tabIds(name).panel} tabIndex={tab === name ? 0 : -1}
                onClick={() => setTab(name)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                  const next = TABS[(TABS.indexOf(name) + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
                  setTab(next);
                  document.getElementById(tabIds(next).tab)?.focus();
                }}
                className={`-mb-px min-h-10 border-b-2 px-3 text-sm font-semibold ${tab === name ? "border-(color:--lime-dark) bg-(--lime)/30 text-(color:--ink)" : "border-transparent text-(color:--muted) hover:text-(color:--ink)"} ${TAB_FOCUS}`}>
                {t(tabKey[name])}
              </button>
            ))}
          </div>
          {error ? <p role="alert" className="mx-3 mt-3 rounded-lg border border-[#f1c7c2] bg-[#fff6f5] px-3 py-2 text-sm text-[#8a1c12]">{error}</p> : null}
          <div className="min-h-0 flex-1 overflow-y-auto p-4" role="tabpanel" id={tabIds(tab).panel} aria-labelledby={tabIds(tab).tab}>
            {tab === "info" ? <InfoTab detail={detail} lists={lists} showSeller={showSeller} locale={locale} patch={patch} /> : null}
            {tab === "activity" ? <ActivityTab detail={detail} locale={locale} /> : null}
            {tab === "notes" ? <NotesTab leadId={leadId} notes={detail.notes} locale={locale} canDeleteAny={showSeller} onChanged={invalidateCrmDetail} /> : null}
          </div>
          <footer className="flex items-center gap-2 border-t border-(color:--line) px-4 py-2.5 text-xs text-(color:--muted)">
            <span className="min-w-0 flex-1 truncate"><span className="font-semibold">{t("id")}</span> <code data-contact-id-value="" className="font-mono">{leadId}</code></span>
            <button type="button" className={`${GHOST_BUTTON} min-h-8! px-2! text-xs!`} onClick={() => void copyId()}>
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? t("copied") : t("copyId")}
            </button>
          </footer>
        </>
      ) : null}
    </aside>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-xs font-semibold text-(color:--muted)">{label}</dt>
      <dd className="min-w-0 text-right text-sm break-words text-(color:--ink)">{value}</dd>
    </div>
  );
}

function InfoTab({ detail, lists, showSeller, locale, patch }: { detail: CrmDetail; lists: CrmList[]; showSeller: boolean; locale: string; patch: (body: Record<string, unknown>) => Promise<boolean> }) {
  const t = useTranslations("Crm.panel");
  const general = useTranslations("Crm")("listGeneral");
  const { contact } = detail;
  const dash = t("empty");
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);
  const full = contact.fields.length >= CRM_FIELDS_MAX;

  async function saveField(fields: CrmCustomField[]) {
    if (!parseCrmFields(fields)) { setFieldError(t("fieldInvalid")); return false; }
    setBusy(true);
    const ok = await patch({ fields });
    setBusy(false);
    return ok;
  }

  return (
    <div className="grid gap-5">
      <dl className="divide-y divide-(color:--line)">
        <Row label={t("phone")} value={contact.phone || dash} />
        <Row label={t("email")} value={contact.email || dash} />
        <Row label={t("website")} value={contact.website || dash} />
        <Row label={t("category")} value={contact.category || dash} />
        {showSeller ? <Row label={t("seller")} value={contact.sellerName || dash} /> : null}
        <div className="flex items-center justify-between gap-4 py-2">
          <dt className="shrink-0 text-xs font-semibold text-(color:--muted)"><label htmlFor="crm-panel-list">{t("list")}</label></dt>
          <dd>
            <select id="crm-panel-list" value={contact.listId || CRM_GENERAL_LIST} onChange={(event) => void patch({ list: event.target.value })} className={`min-h-9 max-w-44 rounded-md border border-(color:--line) bg-(--paper) px-2 text-sm text-(color:--ink) ${TAB_FOCUS}`}>
              <option value={CRM_GENERAL_LIST}>{general}</option>
              {lists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </dd>
        </div>
      </dl>

      <section aria-labelledby="crm-custom-fields">
        <h3 id="crm-custom-fields" className="text-[11px] font-semibold tracking-[0.08em] text-(color:--muted) uppercase">{t("customFields")}</h3>
        {contact.fields.length ? (
          <dl className="mt-1 divide-y divide-(color:--line)">
            {contact.fields.map((field) => (
              <div key={field.label} className="flex items-center gap-2 py-1.5">
                <dt className="shrink-0 text-xs font-semibold text-(color:--muted)">{field.label}</dt>
                <dd className="min-w-0 flex-1 text-right text-sm break-words text-(color:--ink)">{field.value || dash}</dd>
                <button type="button" className={ICON_BUTTON} aria-label={t("fieldRemove", { label: field.label })} disabled={busy} onClick={() => void saveField(contact.fields.filter((item) => item.label !== field.label))}><X size={15} aria-hidden="true" /></button>
              </div>
            ))}
          </dl>
        ) : null}
        {adding ? (
          <form className="mt-2 grid gap-2" onSubmit={async (event) => {
            event.preventDefault();
            setFieldError("");
            if (await saveField([...contact.fields, { label, value }])) { setAdding(false); setLabel(""); setValue(""); }
          }}>
            <input className={FIELD_CLASS} value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t("fieldLabel")} aria-label={t("fieldLabel")} maxLength={40} required autoFocus />
            <input className={FIELD_CLASS} value={value} onChange={(event) => setValue(event.target.value)} placeholder={t("fieldValue")} aria-label={t("fieldValue")} maxLength={200} />
            {fieldError ? <p role="alert" className="text-xs text-[#8a1c12]">{fieldError}</p> : null}
            <div className="flex gap-2">
              <button type="submit" disabled={busy || !label.trim()} className={`${PRIMARY_BUTTON} min-h-10! flex-1`}>{t("fieldSave")}</button>
              <button type="button" className={GHOST_BUTTON} onClick={() => { setAdding(false); setFieldError(""); }}>{t("fieldCancel")}</button>
            </div>
          </form>
        ) : (
          <button type="button" disabled={full} onClick={() => setAdding(true)} className={`${GHOST_BUTTON} mt-2`} title={full ? t("fieldLimit") : undefined}><Plus size={15} aria-hidden="true" />{t("addField")}</button>
        )}
      </section>

      <dl className="divide-y divide-(color:--line) border-t border-(color:--line)">
        <Row label={t("created")} value={formatDateTime(contact.created, locale, dash)} />
        <Row label={t("updated")} value={formatDateTime(contact.updated, locale, dash)} />
      </dl>
    </div>
  );
}

function ActivityTab({ detail, locale }: { detail: CrmDetail; locale: string }) {
  const t = useTranslations("Crm.panel");
  const channels = useTranslations("Crm.channels");
  const stages = useTranslations("Crm.stages");
  if (!detail.activity.length) return <p className="text-sm text-(color:--muted)">{t("activityEmpty")}</p>;
  return (
    <ol className="grid gap-3">
      {detail.activity.map((item) => (
        <li key={item.id} className="rounded-lg border border-(color:--line) p-3">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-(color:--ink)">
            {channels(item.channel)}<span className="text-(color:--ash-400)" aria-hidden="true">·</span>{stages(item.status)}
          </p>
          <p className="text-xs text-(color:--muted)">{formatDateTime(item.contactedAt, locale, t("empty"))}</p>
          {item.message ? <p className="mt-2 text-sm break-words whitespace-pre-wrap text-(color:--ash-800)">{item.message}</p> : null}
          {item.notes ? <p className="mt-1 text-sm break-words whitespace-pre-wrap text-(color:--ash-700)">{item.notes}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function NotesTab({ leadId, notes, locale, canDeleteAny, onChanged }: { leadId: string; notes: CrmNote[]; locale: string; canDeleteAny: boolean; onChanged: () => void }) {
  const t = useTranslations("Crm.panel");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    setBusy(true); setError("");
    const result = await requestJson<{ note: CrmNote }>(`/api/crm/${encodeURIComponent(leadId)}/notes`, { method: "POST", body: JSON.stringify({ body }) });
    setBusy(false);
    if (!result.ok) { setError(t("noteError")); return; }
    setBody("");
    onChanged();
  }
  async function remove(id: string) {
    if (!window.confirm(t("noteDeleteConfirm"))) return;
    const result = await requestJson<{ ok: boolean }>(`/api/crm/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!result.ok) { setError(t("noteError")); return; }
    onChanged();
  }

  return (
    <div className="grid gap-4">
      <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (body.trim()) void add(); }}>
        <label htmlFor="crm-note" className="sr-only">{t("noteLabel")}</label>
        <textarea id="crm-note" className={`${FIELD_CLASS} min-h-24 py-2`} value={body} onChange={(event) => setBody(event.target.value)} placeholder={t("notePlaceholder")} maxLength={CRM_NOTE_MAX} />
        {error ? <p role="alert" className="text-xs text-[#8a1c12]">{error}</p> : null}
        <button type="submit" disabled={busy || !body.trim()} className={`${PRIMARY_BUTTON} min-h-10! justify-self-start`}>{t("noteAdd")}</button>
      </form>
      {notes.length ? (
        <ul className="grid gap-3">
          {notes.map((note) => (
            <li key={note.id} className="rounded-lg border border-(color:--line) p-3">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-xs text-(color:--muted)"><span className="font-semibold text-(color:--ash-700)">{note.authorName}</span>{note.authorName ? " · " : ""}{formatDateTime(note.created, locale, t("empty"))}</p>
                {note.mine || canDeleteAny ? <button type="button" className={`${ICON_BUTTON} -m-2`} aria-label={t("noteDelete")} onClick={() => void remove(note.id)}><Trash2 size={15} aria-hidden="true" /></button> : null}
              </div>
              <p className="mt-1 text-sm break-words whitespace-pre-wrap text-(color:--ink)">{note.body}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-(color:--muted)">{t("notesEmpty")}</p>}
    </div>
  );
}
