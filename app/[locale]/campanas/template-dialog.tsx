"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { BellRing, LoaderCircle, PenLine, Send, Sparkles } from "lucide-react";
import { SiGmail, SiWhatsapp } from "react-icons/si";
import { TEMPLATE_CHANNELS, TEMPLATE_KINDS, TEMPLATE_LIMITS, TEMPLATE_VARIABLES, templateBodyLimit, unknownVariables, type ProposalTemplate, type TemplateChannel, type TemplateKind, type TemplateVariable } from "@/lib/proposal-templates";
import { FOCUS, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson } from "@/app/workspace/workspace-ui";
import { DIALOG, DIALOG_ERROR, useModalDialog } from "@/app/[locale]/negocios/business-edit-dialog";
import { useTemplateError } from "./use-template-error";
import { TemplatePreview } from "./template-preview";
import { VariableInput, VariableTextarea } from "./variable-highlight";

const FIELD = `w-full rounded-lg border border-(color:--line) bg-(--paper) px-3 py-2.5 text-sm text-(color:--ink) disabled:opacity-60 ${FOCUS}`;
const FIELD_LABEL = "text-xs font-semibold text-(color:--ash-800)";
const SEGMENT = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60";

// Selección nueva en lima con texto --ink (resaltado de estados activos).
const SEGMENT_ON = "border-(color:--lime-dark) bg-(--lime) text-(color:--ink)";

export const KindIcon = ({ kind, size = 16 }: { kind: TemplateKind; size?: number }) => (kind === "followup" ? <BellRing size={size} aria-hidden="true" className="shrink-0" /> : <Send size={size} aria-hidden="true" className="shrink-0" />);

export function ChannelIcon({ channel, size = 16 }: { channel: TemplateChannel; size?: number }) {
  return channel === "whatsapp"
    ? <SiWhatsapp size={size} aria-hidden="true" className="shrink-0 text-[#25D366]" />
    : <SiGmail size={size} aria-hidden="true" className="shrink-0 text-[#EA4335]" />;
}

type Form = { name: string; subject: string; body: string };
type Mode = "manual" | "ai";

/** Crear (con `template` ausente) o editar una plantilla. Crear elige el tipo (propuesta o seguimiento) y permite escribirla a mano o pedirle el borrador a Leadtita; `seed` precarga nombre y mensaje (duplicar un predefinido). */
export function TemplateDialog({ template, seed, initialChannel, initialKind = "proposal", businessName, businessDomain = "", onClose, onSaved }: {
  template: ProposalTemplate | null;
  seed?: { name: string; body: string };
  initialChannel: TemplateChannel;
  initialKind?: TemplateKind;
  businessName: string;
  businessDomain?: string;
  onClose: () => void;
  onSaved: (template: ProposalTemplate) => void;
}) {
  const t = useTranslations("Templates.dialog");
  const tKind = useTranslations("Templates.kind");
  const errorMessage = useTemplateError();
  const id = useId();
  const editing = template !== null;
  const [channel, setChannel] = useState<TemplateChannel>(template?.channel ?? initialChannel);
  const [kind, setKind] = useState<TemplateKind>(template?.kind ?? initialKind);
  const [mode, setMode] = useState<Mode>("manual");
  const [form, setForm] = useState<Form>({ name: template?.name ?? seed?.name ?? "", subject: template?.subject ?? "", body: template?.body ?? seed?.body ?? "" });
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "generate">("");
  const [error, setError] = useState("");
  const [fromAi, setFromAi] = useState(false);
  const dialogRef = useModalDialog(onClose);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<"subject" | "body">("body");
  const gmail = channel === "gmail";
  const bodyMax = templateBodyLimit(channel);
  const unknown = unknownVariables(`${gmail ? form.subject : ""} ${form.body}`);

  function insertVariable(name: TemplateVariable) {
    const token = `{${name}}`;
    const key = gmail && lastField.current === "subject" ? "subject" : "body";
    const element = key === "subject" ? subjectRef.current : bodyRef.current;
    const value = form[key];
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? start;
    setForm((current) => ({ ...current, [key]: `${value.slice(0, start)}${token}${value.slice(end)}` }));
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function generate() {
    if (busy) return;
    setBusy("generate");
    setError("");
    const result = await requestJson<{ draft: { name: string; subject: string; body: string } }>("/api/proposal-templates/generate", {
      method: "POST",
      body: JSON.stringify({ channel, kind, instruction: brief.trim() }),
    });
    setBusy("");
    if (!result.ok) return setError(errorMessage(result.error, result.status, t("errGenerate")));
    const { draft } = result.data;
    setForm({ name: draft.name, subject: gmail ? draft.subject : "", body: draft.body });
    setFromAi(true);
    setMode("manual");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const name = form.name.trim();
    const subject = form.subject.trim();
    const body = form.body.trim();
    if (!name || name.length > TEMPLATE_LIMITS.name) return setError(t("errName", { max: TEMPLATE_LIMITS.name }));
    if (gmail && (!subject || subject.length > TEMPLATE_LIMITS.subject || /[\r\n]/.test(subject))) return setError(t("errSubject", { max: TEMPLATE_LIMITS.subject }));
    if (!body || body.length > bodyMax) return setError(t("errBody", { max: bodyMax }));
    setBusy("save");
    setError("");
    const result = await requestJson<{ template: ProposalTemplate }>(editing ? `/api/proposal-templates/${encodeURIComponent(template.id)}` : "/api/proposal-templates", {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify(editing ? { name, ...(gmail ? { subject } : {}), body } : { channel, kind, name, subject: gmail ? subject : "", body }),
    });
    setBusy("");
    if (result.ok && result.data.template) onSaved(result.data.template);
    else setError(errorMessage(result.ok ? "" : result.error, result.ok ? 0 : result.status, t("errSave")));
  }

  const titleId = `${id}-title`;
  const showForm = editing || mode === "manual";
  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={`${DIALOG} ${showForm ? "lg:w-[min(1040px,calc(100vw-32px))]!" : ""}`} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <form onSubmit={submit} className={`grid grid-cols-1 gap-x-6 gap-y-4 p-5 sm:p-6 ${showForm ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]" : ""}`}>
<div className="grid min-w-0 grid-cols-1 gap-4 lg:col-start-1">
        <h2 id={titleId} className="text-xl font-semibold tracking-tight">{editing ? t("editTitle") : t("createTitle")}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h2>

        {editing ? (
          <p className="flex items-center gap-2 text-xs text-(color:--muted)">
            {t("kind")}: <span className="inline-flex items-center gap-1.5 rounded-full border border-(color:--line) bg-(--ash-50) px-2.5 py-1 font-semibold text-(color:--ash-800)"><KindIcon kind={template.kind} size={14} />{tKind(template.kind)}</span>
          </p>
        ) : (
          <>
            <div role="group" aria-label={t("kind")} className="flex gap-2">
              {TEMPLATE_KINDS.map((item) => (
                <button key={item} type="button" aria-pressed={kind === item} disabled={Boolean(busy)} onClick={() => setKind(item)}
                  className={`${SEGMENT} ${FOCUS} ${kind === item ? SEGMENT_ON : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"}`}>
                  <KindIcon kind={item} />{tKind(item)}
                </button>
              ))}
            </div>
            <div role="group" aria-label={t("channel")} className="flex gap-2">
              {TEMPLATE_CHANNELS.map((item) => (
                <button key={item} type="button" aria-pressed={channel === item} disabled={Boolean(busy)} onClick={() => setChannel(item)}
                  className={`${SEGMENT} ${FOCUS} ${channel === item ? "border-(color:--ink) bg-(--ash-100)" : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"}`}>
                  <ChannelIcon channel={item} />{item === "gmail" ? "Gmail" : "WhatsApp"}
                </button>
              ))}
            </div>
            <div role="group" aria-label={t("modeLabel")} className="flex gap-2">
              <button type="button" aria-pressed={mode === "manual"} disabled={Boolean(busy)} onClick={() => setMode("manual")}
                className={`${SEGMENT} ${FOCUS} ${mode === "manual" ? "border-(color:--ink) bg-(--ash-100)" : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"}`}>
                <PenLine size={16} aria-hidden="true" />{t("modeManual")}
              </button>
              <button type="button" aria-pressed={mode === "ai"} disabled={Boolean(busy)} onClick={() => setMode("ai")}
                className={`${SEGMENT} ${FOCUS} ${mode === "ai" ? "border-(color:--ink) bg-(--ash-100)" : "border-(color:--line) bg-(--paper) hover:bg-(--ash-50)"}`}>
                <Sparkles size={16} aria-hidden="true" />{t("modeAi")}
              </button>
            </div>
          </>
        )}

        {!showForm ? (
          <div className="grid gap-3">
            <label htmlFor={`${id}-brief`} className="grid gap-1.5">
              <span className={FIELD_LABEL}>{t("aiBrief")}</span>
              <textarea id={`${id}-brief`} value={brief} onChange={(event) => setBrief(event.target.value)} disabled={busy === "generate"} rows={3}
                maxLength={TEMPLATE_LIMITS.instruction} placeholder={t("aiPlaceholder")} className={`${FIELD} resize-y`} aria-describedby={`${id}-brief-hint`} />
            </label>
            <p id={`${id}-brief-hint`} className="text-xs text-(color:--muted)">{t("aiHint", { name: businessName })}</p>
            <button type="button" className={`${PRIMARY_BUTTON} justify-self-start`} disabled={busy === "generate"} aria-busy={busy === "generate" || undefined} onClick={() => void generate()}>
              {busy === "generate" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
              {busy === "generate" ? t("aiGenerating") : t("aiGenerate")}
            </button>
          </div>
        ) : (
          <>
            {fromAi ? <p role="status" className="flex items-center gap-2 rounded-lg bg-(--ash-100) px-3 py-2 text-xs font-medium text-(color:--ash-800)"><Sparkles size={14} aria-hidden="true" className="shrink-0" />{t("aiDraftNote")}</p> : null}
            <label htmlFor={`${id}-name`} className="grid gap-1.5">
              <span className={FIELD_LABEL}>{t("name")}</span>
              <input id={`${id}-name`} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} disabled={Boolean(busy)}
                className={FIELD} maxLength={TEMPLATE_LIMITS.name} placeholder={t("namePlaceholder")} required autoComplete="off" />
            </label>
            {gmail ? (
              <label htmlFor={`${id}-subject`} className="grid gap-1.5">
                <span className={FIELD_LABEL}>{t("subject")}</span>
                <VariableInput id={`${id}-subject`} inputRef={subjectRef} value={form.subject} onFocus={() => { lastField.current = "subject"; }}
                  onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))} disabled={Boolean(busy)}
                  className={FIELD} maxLength={TEMPLATE_LIMITS.subject} required autoComplete="off" />
              </label>
            ) : null}
            <div className="grid gap-1.5">
              <label htmlFor={`${id}-body`} className={FIELD_LABEL}>{t("body")}</label>
              <VariableTextarea id={`${id}-body`} textareaRef={bodyRef} value={form.body} onFocus={() => { lastField.current = "body"; }}
                onChange={(event) => setForm((current) => ({ ...current, body: event.target.value }))} disabled={Boolean(busy)}
                className={`${FIELD} resize-y`} rows={gmail ? 7 : 5} maxLength={bodyMax} required aria-describedby={`${id}-count`} />
              <p id={`${id}-count`} className="text-right text-xs text-(color:--muted) tabular-nums">{t("chars", { count: form.body.length, max: bodyMax })}</p>
            </div>
            <div className="grid gap-1.5">
              <p className={FIELD_LABEL} id={`${id}-vars`}>{t("variables")}</p>
              <div role="group" aria-labelledby={`${id}-vars`} className="flex flex-wrap gap-1.5">
                {TEMPLATE_VARIABLES.map((name) => (
                  <button key={name} type="button" disabled={Boolean(busy)} onClick={() => insertVariable(name)} title={t(`variable.${name}`)}
                    className={`rounded-full border border-(color:--line) bg-(--ash-50) px-3 py-1.5 font-mono text-xs text-(color:--ash-800) hover:bg-(--ash-100) disabled:opacity-60 ${FOCUS}`}>
                    {`{${name}}`}
                  </button>
                ))}
              </div>
              <p className="text-xs text-(color:--muted)">{t("variablesHint")}</p>
              {unknown.length ? <p role="status" className="text-xs font-medium text-[#8a1c12]">{t("unknownVariables", { names: unknown.map((name) => `{${name}}`).join(", ") })}</p> : null}
            </div>
          </>
        )}

</div>
        {showForm ? <TemplatePreview channel={channel} subject={form.subject} body={form.body} businessName={businessName} businessDomain={businessDomain} className="lg:sticky lg:top-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start" /> : null}
        <div className="grid gap-4 lg:col-start-1">
        {error ? <p role="alert" className={DIALOG_ERROR}>{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={Boolean(busy)} onClick={() => dialogRef.current?.close()}>{t("cancel")}</button>
          {showForm ? (
            <button type="submit" className={PRIMARY_BUTTON} disabled={Boolean(busy)} aria-busy={busy === "save" || undefined}>
              {busy === "save" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}{t("save")}
            </button>
          ) : null}
        </div>
        </div>
      </form>
    </dialog>
  );
}

const DANGER_BUTTON = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#8a1c12] px-5 text-sm font-semibold text-(color:--paper) hover:bg-[#6f160e] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

/** Confirmación de borrado: DELETE /api/proposal-templates/<id>. */
export function DeleteTemplateDialog({ template, onClose, onDeleted }: { template: ProposalTemplate; onClose: () => void; onDeleted: (id: string) => void }) {
  const t = useTranslations("Templates.deleteDialog");
  const errorMessage = useTemplateError();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useModalDialog(onClose);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    const result = await requestJson<{ deletedId: string }>(`/api/proposal-templates/${encodeURIComponent(template.id)}`, { method: "DELETE" });
    setBusy(false);
    // 404 = ya no existe: el resultado buscado igual.
    if (result.ok || result.status === 404) onDeleted(template.id);
    else setError(errorMessage(result.error, result.status, t("error")));
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={`${DIALOG} w-[min(440px,calc(100vw-32px))]!`} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <div className="grid grid-cols-1 gap-4 p-5 sm:p-6">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t("title")}<span className="text-(color:--lime-dark)" aria-hidden="true">.</span></h2>
        <p id={`${id}-text`} className="text-sm text-(color:--ash-800)">{t("text", { name: template.name })}</p>
        {error ? <p role="alert" className={DIALOG_ERROR}>{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => dialogRef.current?.close()}>{t("cancel")}</button>
          <button type="button" className={DANGER_BUTTON} disabled={busy} aria-busy={busy || undefined} onClick={() => void confirm()}>
            {busy ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}{t("confirm")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
