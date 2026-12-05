"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Bot, Eye, FileSpreadsheet, FileText, Mail, MessageCircle, User, X } from "lucide-react";
import { DIALOG, useModalDialog } from "@/app/ui/use-modal-dialog";
import { ErrorBanner, FOCUS, LoadingState, requestJson } from "@/app/workspace/workspace-ui";
import { RoleChip, useFormatters, useTeamError } from "./team-ui";
import type { ActivityItem, TeamRole } from "./teams-types";

// Conversación de Leadtita de un miembro, de solo lectura (GET /api/teams/activity/<id>/conversation). El servidor ya deja solo lo de este negocio.

type Attachment = { name: string; kind: string; rows: number | null; source: "drive" | "upload" };
type Suggestion = { leadName: string; messages: { channel: "whatsapp" | "email"; subject: string; text: string }[] };
type ConversationMessage = { role: "user" | "assistant"; content: string; redacted?: "drive"; at: number | null; attachments: Attachment[]; generated: Suggestion[] };
export type ConversationPayload = {
  conversation: { id: string; title: string; archived: boolean; actor: { id: string; name: string; email: string; role: TeamRole }; messageCount: number; truncated: boolean; messages: ConversationMessage[] };
};

type State = { key: number; data?: ConversationPayload["conversation"]; error?: string } | null;

function Bubble({ message, author }: { message: ConversationMessage; author: string }) {
  const t = useTranslations("Teams.activity.conversation");
  const format = useFormatters();
  const mine = message.role === "user";
  return (
    <li className={`grid w-fit min-w-0 max-w-[90%] gap-1.5 rounded-xl border px-3 py-2.5 ${mine ? "justify-self-end rounded-br-sm border-(color:--ash-300) bg-(--ash-150)" : "justify-self-start rounded-bl-sm border-(color:--line) bg-(--paper)"}`}>
      <span className="flex items-center gap-1.5 text-[11px] text-(color:--ash-700)">
        {mine ? <User size={12} aria-hidden="true" /> : <Bot size={12} aria-hidden="true" />}
        <strong className="min-w-0 truncate font-semibold text-(color:--ink)">{mine ? author : t("assistant")}</strong>
        {message.at !== null ? <time className="ml-auto whitespace-nowrap pl-3 tabular-nums" dateTime={new Date(message.at).toISOString()}>{format.dateTime(new Date(message.at).toISOString())}</time> : null}
      </span>
      {message.redacted === "drive"
        ? <p className="m-0 text-xs italic text-(color:--ash-700)">{t("redactedDrive")}</p>
        : message.content ? <p className="m-0 whitespace-pre-wrap break-words text-[13px] leading-normal text-(color:--ink)">{message.content}</p> : null}
      {message.attachments.length > 0 ? (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t("attachments")}>
          {message.attachments.map((file, index) => {
            const Icon = file.kind === "csv" ? FileSpreadsheet : FileText;
            return (
              <li key={index} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-(color:--line) bg-(--paper) px-2 py-0.5 text-[11px] text-(color:--ash-800)">
                <Icon size={11} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 max-w-50 truncate">{file.name}</span>
                {file.rows !== null ? <span className="shrink-0 text-(color:--muted)">· {t("rows", { rows: format.number(file.rows) })}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {message.generated.map((group, groupIndex) => (
        <div key={groupIndex} className="grid gap-1.5">
          <p className="m-0 text-xs font-semibold text-(color:--ink)">{t("suggestionsFor", { lead: group.leadName || t("noLead") })}</p>
          {group.messages.map((item, index) => {
            const Icon = item.channel === "email" ? Mail : MessageCircle;
            return (
              <div key={index} className="grid gap-1 rounded-lg border border-(color:--line) bg-(--ash-50) p-2.5">
                <span className="flex items-center gap-1.5 text-[11px] text-(color:--ash-700)">
                  <Icon size={12} aria-hidden="true" />{t(item.channel)}
                  {item.subject ? <strong className="font-semibold text-(color:--ink)">· {item.subject}</strong> : null}
                </span>
                <p className="m-0 whitespace-pre-wrap break-words text-[13px] leading-normal text-(color:--ink)">{item.text}</p>
              </div>
            );
          })}
        </div>
      ))}
    </li>
  );
}

/** Diálogo modal nativo de solo lectura; se monta solo mientras está abierto (el navegador devuelve el foco al botón que lo abrió). */
export function ConversationDialog({ item, onClose }: { item: ActivityItem; onClose: () => void }) {
  const t = useTranslations("Teams.activity.conversation");
  const errorMessage = useTeamError();
  const titleId = useId();
  const dialogRef = useModalDialog(onClose);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>(null);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<ConversationPayload>(`/api/teams/activity/${encodeURIComponent(item.id)}/conversation`, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setState(response.ok ? { key: attempt, data: response.data.conversation } : { key: attempt, error: errorMessage(response.error, response.status) });
    });
    return () => controller.abort();
  }, [item.id, attempt, errorMessage]);

  const loading = state?.key !== attempt;
  const data = loading ? undefined : state?.data;
  const author = item.actor.name || item.actor.email;
  const retry = () => { setState(null); setAttempt((value) => value + 1); };

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className={`${DIALOG} sm:w-[min(680px,calc(100vw-32px))]`}>
      <div className="grid max-h-[calc(100dvh-32px)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 p-4 sm:p-5">
        <header className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-(--lime) text-(color:--ink)" aria-hidden="true"><Bot size={20} /></span>
          <div className="grid min-w-0 flex-1 gap-1">
            <h2 id={titleId} className="m-0 break-words text-lg font-bold leading-tight tracking-tight">{data?.title || t("title")}</h2>
            <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-(color:--muted)">
              <span className="min-w-0 truncate font-semibold text-(color:--ink)">{author}</span>
              <RoleChip role={data?.actor.role ?? item.actor.role} />
              {data ? <span>{t("messageCount", { count: data.messageCount })}</span> : null}
              {data?.archived ? <span>· {t("archived")}</span> : null}
            </p>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label={t("close")} className={`grid size-10 shrink-0 place-items-center rounded-lg text-(color:--muted) hover:bg-(--ash-100) hover:text-(color:--ink) ${FOCUS}`}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <p className="m-0 flex items-start gap-2 rounded-lg border border-(color:--ash-200) bg-(--ash-50) px-3 py-2 text-[11px] leading-snug text-(color:--ash-800)">
          <Eye size={14} aria-hidden="true" className="mt-px shrink-0 text-(color:--ash-700)" />{t("readOnly")}
        </p>
        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1" aria-busy={loading}>
          {loading ? <LoadingState label={t("loading")} /> : null}
          {!loading && state?.error ? <ErrorBanner message={state.error} onRetry={retry} /> : null}
          {data ? (
            <div className="grid gap-2.5">
              {data.truncated ? <p className="m-0 text-xs text-(color:--muted)">{t("truncated", { count: data.messages.length })}</p> : null}
              {data.messages.length === 0 ? <p className="m-0 text-sm text-(color:--muted)">{t("empty")}</p> : null}
              <ol className="m-0 grid list-none gap-2.5 p-0">
                {data.messages.map((message, index) => <Bubble key={index} message={message} author={author} />)}
              </ol>
            </div>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
