"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { isSendCapCode } from "@/lib/send-caps";
import { CircleAlert, Clock, LoaderCircle, Send, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { invalidateLeadSuite } from "@/lib/client/use-swr";
import { buildThread, canReplyVia, suggestedSubject } from "@/lib/lead-thread";
import type { ThreadEntry } from "@/lib/lead-thread";
import type { LeadContact } from "@/lib/lead-suite";
import { parseWhatsAppFormat } from "@/lib/whatsapp-format";
import type { WaNode } from "@/lib/whatsapp-format";
import { channelIcons } from "./contact-form";

// Modal central de una respuesta de "Respuestas recientes": conversación completa con el lead (envíos y respuestas, del
// historial de contactos) y compositor para contestar por el mismo canal, sin salir de la app. El envío lo hace
// POST /api/lead-suite/contacts/reply (mismo caso de uso que las propuestas de Leadtita).

const TEXT_MAX = 1500;
const SUBJECT_MAX = 200;
const REFRESH_AFTER_SEND_MS = 3_000;
const KNOWN_ERRORS = ["needs_whatsapp", "needs_gmail", "recipient_missing", "whatsapp_monthly_limit", "gmail_quota", "whatsapp_unavailable", "rate_limited", "lead_not_found", "invalid_request"] as const;

type History = { status: "loading" } | { status: "error" } | { status: "ready"; items: LeadContact[] };
type Sent = { id: string; channel: "whatsapp" | "email"; subject: string; text: string; atMs: number; status: "queued" | "sent" };
type SendState = { status: "idle" } | { status: "sending" } | { status: "done"; channel: "whatsapp" | "email" } | { status: "error"; code: string };

// Texto de una burbuja: en WhatsApp se ve con su formato (negrita, cursiva, tachado, código); el resto, tal cual.
function renderWa(nodes: WaNode[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text": return node.text;
      case "bold": return <strong key={index}>{renderWa(node.children)}</strong>;
      case "italic": return <em key={index}>{renderWa(node.children)}</em>;
      case "strike": return <s key={index}>{renderWa(node.children)}</s>;
      case "code": return <code key={index} className="rounded bg-(--ash-950)/10 px-1 font-mono text-[0.92em]">{node.text}</code>;
      case "mono": return <code key={index} className="my-0.5 block rounded bg-(--ash-950)/10 px-2 py-1 font-mono text-[0.92em]">{node.text}</code>;
    }
  });
}
const bubbleText = (text: string, channel: string): ReactNode => (channel === "whatsapp" ? renderWa(parseWhatsAppFormat(text)) : text);

export function ReplyThreadDialog({ target, onClose }: { target: LeadContact | null; onClose: () => void }) {
  const t = useTranslations("leadSuite");
  const capsT = useTranslations("SendCaps");
  const format = useFormatter();
  const uid = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const refreshTimer = useRef<number | undefined>(undefined);
  const [history, setHistory] = useState<History>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [text, setText] = useState("");
  const [subject, setSubject] = useState("");
  const [subjectEdited, setSubjectEdited] = useState(false);
  const [send, setSend] = useState<SendState>({ status: "idle" });
  const [sent, setSent] = useState<Sent[]>([]);
  const [openedFor, setOpenedFor] = useState<LeadContact | null>(null);
  const leadId = target?.leadId ?? "";

  // Al abrir otra respuesta se descarta todo lo de la anterior (estado derivado, sin efecto).
  if (target && target !== openedFor) {
    const sameLead = target.leadId === openedFor?.leadId;
    setOpenedFor(target);
    if (!sameLead) {
      setHistory({ status: "loading" });
      setSent([]);
    }
    setText("");
    setSubject("");
    setSubjectEdited(false);
    setSend({ status: "idle" });
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (target && !dialog.open) dialog.showModal();
    if (!target && dialog.open) dialog.close();
  }, [target]);

  useEffect(() => () => window.clearTimeout(refreshTimer.current), []);

  // Historial del lead (del negocio activo). Una respuesta vieja de otro lead se descarta.
  useEffect(() => {
    if (!leadId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/lead-suite/contacts?leadId=${encodeURIComponent(leadId)}`, { cache: "no-store" });
        const body = await response.json().catch(() => null) as { items?: LeadContact[] } | null;
        if (cancelled) return;
        setHistory(response.ok && Array.isArray(body?.items) ? { status: "ready", items: body.items } : { status: "error" });
      } catch {
        if (!cancelled) setHistory({ status: "error" });
      }
    })();
    return () => { cancelled = true; };
  }, [leadId, reloadKey]);

  const thread = useMemo(() => (history.status === "ready" ? buildThread(history.items) : []), [history]);
  // Lo recién enviado se muestra al instante; deja de mostrarse aparte cuando el historial ya lo trae.
  const shownSent = sent.filter((item) => !thread.some((entry) => entry.kind === "out" && entry.channel === item.channel && entry.text === item.text && Date.parse(entry.at) >= item.atMs - 60_000));
  const channel = target?.channel ?? "other";
  const replyChannel = canReplyVia(channel) ? (channel as "whatsapp" | "email") : null;
  const defaultSubject = useMemo(() => suggestedSubject(thread), [thread]);
  const emailSubject = subjectEdited ? subject : defaultSubject;
  const ready = history.status === "ready";
  const busy = send.status === "sending";
  const canSubmit = !busy && Boolean(text.trim()) && (replyChannel !== "email" || Boolean(emailSubject.trim()));

  useEffect(() => {
    const log = logRef.current;
    if (log && ready) log.scrollTop = log.scrollHeight;
  }, [ready, thread.length, shownSent.length]);

  useEffect(() => {
    if (ready && replyChannel) textRef.current?.focus();
  }, [ready, replyChannel, openedFor]);

  function close() {
    if (!busy) onClose();
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!target || !replyChannel || !canSubmit) return;
    const body = text.trim();
    const mail = replyChannel === "email" ? emailSubject.trim() : "";
    setSend({ status: "sending" });
    try {
      const response = await fetch("/api/lead-suite/contacts/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadId: target.leadId, channel: replyChannel, ...(replyChannel === "email" ? { subject: mail } : {}), text: body }),
      });
      const result = await response.json().catch(() => null) as { code?: string; status?: "queued" | "sent" } | null;
      if (!response.ok) {
        setSend({ status: "error", code: response.status === 401 ? "signIn" : result?.code ?? "send_failed" });
        return;
      }
      setSent((current) => [...current, { id: `${Date.now()}`, channel: replyChannel, subject: mail, text: body, atMs: Date.now(), status: result?.status ?? "queued" }]);
      invalidateLeadSuite();
      setText("");
      setSend({ status: "done", channel: replyChannel });
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => setReloadKey((key) => key + 1), REFRESH_AFTER_SEND_MS);
    } catch {
      setSend({ status: "error", code: "send_failed" });
    }
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    }
  }

  const when = (value: string | number) => format.dateTime(new Date(value), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const ChannelIcon = channelIcons[channel] ?? channelIcons.other;
  const channelName = t(`channels.${channel}`);
  const errorCode = send.status === "error" ? send.code : "";
  const errorKey = (KNOWN_ERRORS as readonly string[]).includes(errorCode) ? errorCode : "send_failed";
  const errorText = errorCode === "signIn" ? t("signIn") : isSendCapCode(errorCode) ? capsT(`errors.${errorCode}`) : errorCode ? t(`thread.errors.${errorKey}` as "thread.errors.send_failed") : "";

  function bubble(entry: ThreadEntry) {
    if (entry.kind === "event") {
      return (
        <li key={entry.id} className="flex items-center justify-center gap-2 py-1 text-xs text-(color:--muted)">
          <span className="ls-chip" data-status={entry.status}>{t(`statuses.${entry.status}`)}</span>
          {entry.text && <span className="truncate">{entry.text}</span>}
          <time dateTime={entry.at}>{when(entry.at)}</time>
        </li>
      );
    }
    const incoming = entry.kind === "in";
    const EntryIcon = channelIcons[entry.channel] ?? channelIcons.other;
    return (
      <li key={entry.id} data-testid={incoming ? "thread-in" : "thread-out"} className={`flex flex-col gap-1 ${incoming ? "items-start" : "items-end"}`}>
        <div className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap ${incoming ? "rounded-bl-md bg-(--ash-150)" : "rounded-br-md bg-(--lime)"}${entry.id === target?.id ? " ring-2 ring-(--lime-dark)" : ""}`}>
          {entry.subject && <strong className="mb-1 block">{entry.subject}</strong>}
          {entry.text ? bubbleText(entry.text, entry.channel) : <span className="text-(color:--muted)">{t("thread.noText")}</span>}
        </div>
        <span className="flex items-center gap-1.5 px-1 text-xs text-(color:--muted)">
          <EntryIcon size={12} aria-hidden="true" />
          {incoming ? t("thread.received") : t("thread.you")} · <time dateTime={entry.at}>{when(entry.at)}</time>
        </span>
      </li>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${uid}-title`}
      data-testid="ls-reply-thread"
      onClose={onClose}
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-0 m-auto h-fit max-h-[85dvh] w-[min(44rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-2xl border border-(--line) bg-(--paper) p-0 text-(color:--ink) shadow-[0_28px_56px_-28px_rgb(23_25_24/0.38)] open:flex open:flex-col backdrop:bg-[color-mix(in_srgb,var(--ash-950)_38%,transparent)] max-sm:h-[calc(100dvh-1rem)] max-sm:max-h-none max-sm:w-[calc(100vw-1rem)] max-sm:rounded-xl"
    >
      {target && (
        <>
          <header className="flex flex-none items-center gap-3 border-b border-(--line) px-5 py-4">
            <span className="grid size-10 flex-none place-items-center rounded-xl bg-(--lime)"><ChannelIcon size={18} aria-hidden={true} /></span>
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-title`} className="m-0 truncate text-lg leading-tight font-semibold tracking-tight">{t("thread.title", { name: target.leadName })}</h2>
              <p className="m-0 flex items-center gap-2 text-xs text-(color:--muted)">
                <span className="ls-chip" data-status={target.status}>{t(`statuses.${target.status}`)}</span>
                <span>{channelName} · <time dateTime={target.contactedAt}>{when(target.contactedAt)}</time></span>
              </p>
            </div>
            <button type="button" className="modal-close" onClick={close} aria-label={t("thread.close")}><X size={18} aria-hidden="true" /></button>
          </header>

          <div ref={logRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
            {history.status === "loading" && <p role="status" className="ls-muted flex items-center gap-2"><LoaderCircle className="modal-spin" size={15} aria-hidden="true" />{t("thread.loading")}</p>}
            {history.status === "error" && (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                <CircleAlert size={16} aria-hidden="true" /><span>{t("thread.error")}</span>
                <button type="button" className="auth-secondary-button ls-button" onClick={() => { setHistory({ status: "loading" }); setReloadKey((key) => key + 1); }}>{t("thread.retry")}</button>
              </div>
            )}
            {ready && !thread.length && !shownSent.length && <p className="ls-muted">{t("thread.empty")}</p>}
            {ready && (thread.length > 0 || shownSent.length > 0) && (
              <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-label={t("thread.title", { name: target.leadName })}>
                {thread.map(bubble)}
                {shownSent.map((item) => (
                  <li key={item.id} data-testid="thread-out" className="flex flex-col items-end gap-1">
                    <div className="max-w-[88%] rounded-2xl rounded-br-md bg-(--lime) px-3.5 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
                      {item.subject && <strong className="mb-1 block">{item.subject}</strong>}{bubbleText(item.text, item.channel)}
                    </div>
                    <span className="flex items-center gap-1.5 px-1 text-xs text-(color:--muted)"><Clock size={12} aria-hidden="true" />{t("thread.you")} · {item.status === "queued" ? t("thread.queuedTag") : t("thread.sentTag")}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <footer className="flex-none border-t border-(--line) bg-(--ash-50) px-5 py-4">
            {replyChannel ? (
              <form onSubmit={submit} className="flex flex-col gap-2.5" noValidate>
                <label htmlFor={`${uid}-text`} className="modal-label">{t("thread.replyVia", { channel: channelName })}</label>
                {replyChannel === "email" && (
                  <input
                    type="text"
                    aria-label={t("thread.subject")}
                    placeholder={t("thread.subject")}
                    value={emailSubject}
                    maxLength={SUBJECT_MAX}
                    disabled={busy}
                    onChange={(event) => { setSubject(event.target.value); setSubjectEdited(true); }}
                    className="w-full rounded-lg border border-(--line) bg-(--paper) px-3 py-2 text-sm"
                  />
                )}
                <textarea
                  ref={textRef}
                  id={`${uid}-text`}
                  rows={3}
                  value={text}
                  maxLength={TEXT_MAX}
                  placeholder={t("thread.placeholder")}
                  disabled={busy}
                  onChange={(event) => { setText(event.target.value); if (send.status !== "sending") setSend({ status: "idle" }); }}
                  onKeyDown={onComposerKey}
                  className="max-h-48 min-h-20 w-full resize-y rounded-lg border border-(--line) bg-(--paper) px-3 py-2 text-sm leading-relaxed"
                />
                <div className="flex items-center gap-3">
                  <span className="flex-1 text-xs text-(color:--muted)">{t("thread.hint")} · {text.length}/{TEXT_MAX}</span>
                  <button type="submit" className="primary-button ls-button" disabled={!canSubmit} data-testid="thread-send">
                    {busy ? <LoaderCircle className="modal-spin" size={15} aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                    {busy ? t("thread.sending") : t("thread.send")}
                  </button>
                </div>
                <div aria-live="polite" className="text-xs">
                  {send.status === "done" && <p role="status" className="m-0 text-(color:--ash-700)">{send.channel === "whatsapp" ? t("thread.queued") : t("thread.delivered")}</p>}
                  {errorText && (
                    <p role="alert" className="m-0 flex flex-wrap items-center gap-x-2 text-red-700">
                      <span>{errorText}</span>
                      {(errorCode === "needs_whatsapp" || errorCode === "needs_gmail") && <Link href="/integraciones" className="font-semibold underline">{t("thread.connect")}</Link>}
                    </p>
                  )}
                </div>
              </form>
            ) : <p className="ls-muted text-sm">{t("thread.unsupported", { channel: channelName })}</p>}
          </footer>
        </>
      )}
    </dialog>
  );
}
