"use client";

import { Fragment, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ClipboardEvent, CSSProperties, DragEvent, FormEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ErrorReportButton } from "@/app/feedback-dialog";
import { BrandMark } from "@/app/brand-logo";
import { isForActiveBusiness, useActiveBusinessId } from "@/app/active-business";
import { ArrowDown, ArrowUp, ArrowUpRight, AtSign, Ban, BadgeCheck, Bookmark, BrainCircuit, BriefcaseBusiness, Building2, CalendarCheck, CalendarClock, CalendarPlus, ChartNoAxesCombined, Check, ChevronRight, CircleAlert, CircleCheck, CircleHelp, ClipboardPlus, Coins, ContactRound, Copy, Download, FilePlus2, FileSearch, FileText, FileUp, Filter, FolderOpen, Globe, History, Image as ImageIcon, Layers3, ListChecks, ListFilter, ListPlus, LoaderCircle, Mail, MailPlus, Mails, MessagesSquare, Maximize2, MessageCircle, MessageSquarePlus, MessageSquareText, PackagePlus, PencilLine, Plus, RotateCcw, ScanSearch, Search, Send, Sheet, Sparkles, Square, SquarePen, Star, StickyNote, Tag, Trash2, Upload, UserPen, UserPlus, UserRoundPen, UserRoundPlus, UserRoundX, X, Wrench } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ContactChannel, ContactStatus } from "@/lib/lead-suite";
import { renderMarkdown } from "@/lib/markdown";
import { isSendCapCode, meterLines, type SendUsageView } from "@/lib/send-caps";
import { MAX_BATCH_LEADS } from "@/lib/leadtita-limits";
import { parseLeadRules, type LeadRule } from "@/lib/lead-rules";
import { findingsForTag } from "@/lib/analysis-format";
import { cleanWebsiteUrl, displayWebsite } from "@/lib/url-display";
import { getSocialProfileUrl, type Lead, type SocialNetwork } from "@/lib/types";
import WhatsAppContact from "@/app/whatsapp-contact";
import type { IconType } from "react-icons";
import { FaFacebook, FaInstagram, FaLinkedin, FaWhatsapp, FaYoutube } from "react-icons/fa";
import { getSession, refreshSession } from "@/lib/client/session";
import { invalidateLeadSuite, useSwr } from "@/lib/client/use-swr";
import { messageModelsQuery, type MessageModel } from "../leadtita/leads-sidebar-queries";
import { deactivateConversations, fetchConversationList, loadConversation, loadHistory, MAX_STORED_MESSAGES, mergeHistory, newConversationId, saveConversation, scheduleServerSave, setActiveConversation, syncWithServer, type HistoryItem, type StoredConversation } from "@/lib/client/leadtita-history";
import { GoogleDriveConnect, GoogleFeatureConnectButton, type ConnectedDriveFile } from "@/app/google-drive-connect";
import { WhatsAppConnectCard } from "@/app/whatsapp-connect";
import { Popover } from "@/app/ui/popover";
import { ResultActionsMenu } from "./result-actions-menu";
import { useTeamAccess } from "@/app/team-access";
import { Link } from "@/i18n/navigation";
import { humanizeOperation } from "@/lib/mcp-display";
import { MCP_CHAIN_LIMIT, MCP_RESULT_FOOTER } from "@/lib/leadtita-trust";
import { MAX_MCP_FOLLOWUP_CHARS, MAX_MCP_RESULT_CHARS, truncateWithMarker } from "@/lib/leadtita-limits";
import { McpArguments, McpUsageCard } from "./mcp-view";

import { ChannelsControl, ChatControls, OPEN_CHANNEL_CONNECT_EVENT, type LeadtitaMode, type LeadtitaSalesChannel } from "./chat-controls";
import { AttachIntegrations } from "./attach-integrations";
import { SCHEDULED_EVENT, SchedulePicker, sendAtValid } from "./schedule-picker";
import { ScheduledButton } from "./scheduled-dialog";
import { SendRecommendations } from "./send-recommendations";
import { BatchReview, batchReviewCount, batchReviewPayload, batchReviewReady, initialBatchReview, type BatchReviewRow, type BatchReviewState } from "./batch-review";
import { runsWithoutAsking, useLeadtitaPermission, type LeadtitaPermission } from "./chat-permissions";
import { LEAD_DRAG_TYPE, LeadMentionPopover, MENTION_LEAD_EVENT, readDraggedLead, requestLeadMention, type MentionLeadOption } from "./lead-mention-popover";
import { SiGmail, SiGoogledrive, SiWhatsapp } from "react-icons/si";
import { trackMetaOnce } from "@/lib/client/meta-pixel";
import { trackFirstOutreach } from "@/lib/client/meta-pixel-session";
import { notifyInsufficientCredits } from "@/lib/client/insufficient-credits";
import "./chat-panel.css";

// Leadtita page shortcuts: one click sends the prompt with its mode/channel; channel ones open the connect step first if needed.
type PageShortcut = { key: "email" | "whatsapp" | "search" | "today"; Icon: typeof Mail; mode: LeadtitaMode; channel: LeadtitaSalesChannel };
const PAGE_SHORTCUTS: PageShortcut[] = [
  { key: "email", Icon: Mail, mode: "seller", channel: "gmail" },
  { key: "whatsapp", Icon: MessageCircle, mode: "seller", channel: "whatsapp" },
  { key: "search", Icon: Search, mode: "generator", channel: null },
  { key: "today", Icon: CalendarCheck, mode: "planner", channel: null },
];

// Last chosen mode survives reloads; memory fallback keeps the selector working when storage is blocked.
const MODE_KEY = "leadta:leadtita-mode";
const isMode = (value: unknown): value is LeadtitaMode => value === "seller" || value === "generator" || value === "planner";
let modeMemory: LeadtitaMode = "seller";
const modeListeners = new Set<() => void>();
function readMode(): LeadtitaMode {
  try { const saved = localStorage.getItem(MODE_KEY); return isMode(saved) ? saved : modeMemory; } catch { return modeMemory; }
}
export function writeMode(value: LeadtitaMode) {
  modeMemory = value;
  try { localStorage.setItem(MODE_KEY, value); } catch {}
  modeListeners.forEach((listener) => listener());
}
function subscribeMode(listener: () => void) {
  modeListeners.add(listener);
  return () => { modeListeners.delete(listener); };
}

type LeadMentionSpan = { start: number; end: number; leadId: string; name: string };
type ToolProgressItem = { id: string; name?: string; label: string; detail?: string; status: "running" | "done" | "failed" };

const TOOL_HISTORY_ICON: Record<string, LucideIcon> = {
  search_leads: Search, offer_lead_choices: ListChecks, lead_history: History,
  propose_record_contact: ContactRound, propose_update_contact: UserRoundPen, propose_delete_contact: UserRoundX,
  propose_update_status: BadgeCheck, propose_add_note: StickyNote, remember_account_context: BrainCircuit,
  followup_feedback: ChartNoAxesCombined, lead_brief: FileSearch, suggest_messages: MessageSquareText,
  enrich_leads: Globe, propose_analyze_pains: Sparkles, propose_add_lead: UserRoundPlus,
  propose_search_businesses: Building2, list_batches: Layers3,
  analyze_batch_pains: ScanSearch, suggest_batch_messages: MessagesSquare, propose_filter_batch: ListFilter,
  propose_update_lead: UserPen, propose_unsave_saved_leads: Bookmark, update_commercial_profile: BriefcaseBusiness, propose_import_leads: FilePlus2,
  propose_import_contacts: ClipboardPlus, propose_send_email: MailPlus, propose_send_email_batch: Mails,
  propose_send_whatsapp_batch: MessageCircle, propose_create_meeting: CalendarClock, list_google_files: FolderOpen,
  read_google_file: FileText,
};

function renderUserMessage(content: string, mentions: LeadMentionSpan[] = []) {
  const valid = mentions
    .filter((mention) => Number.isInteger(mention.start) && Number.isInteger(mention.end) && mention.start >= 0 && mention.end <= content.length && mention.end > mention.start && content.slice(mention.start, mention.end) === `@${mention.name}`)
    .sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const mention of valid) {
    if (mention.start < cursor) continue;
    if (mention.start > cursor) parts.push(content.slice(cursor, mention.start));
    parts.push(<span className="ls-chat__lead-mention" key={`${mention.start}:${mention.leadId}`}>{content.slice(mention.start, mention.end)}</span>);
    cursor = mention.end;
  }
  if (cursor < content.length) parts.push(content.slice(cursor));
  return parts;
}

const ChatDraftInput = memo(forwardRef<HTMLTextAreaElement, {
  command: { value: string; revision: number };
  mentions: LeadMentionSpan[];
  mentionMirrorRef: RefObject<HTMLDivElement | null>;
  className?: string;
  placeholder: string;
  maxLength: number;
  describedBy: string;
  mention?: boolean;
  controls?: string;
  activeDescendant?: string;
  onDraftChange: (value: string, caret: number) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onScroll: () => void;
}>(function ChatDraftInput({ command, mentions, mentionMirrorRef, className, placeholder, maxLength, describedBy, mention, controls, activeDescendant, onDraftChange, onKeyDown, onPaste, onScroll }, ref) {
  const [value, setValue] = useState(command.value);
  const lastRevision = useRef(command.revision);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => inputRef.current as HTMLTextAreaElement, []);

  useEffect(() => {
    if (command.revision === lastRevision.current) return;
    lastRevision.current = command.revision;
    setValue(command.value);
  }, [command]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
    onScroll();
  }, [value, onScroll]);

  return (
    <div className="ls-chat__input-wrap">
      <div ref={mentionMirrorRef} className="ls-chat__input-highlight" aria-hidden="true">
        {renderUserMessage(value, mentions)}{value.endsWith("\n") ? "\n" : ""}
      </div>
      <textarea
        id="ls-chat-input"
        ref={inputRef}
        className={className}
        value={value}
        rows={1}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => { setValue(event.target.value); onDraftChange(event.target.value, event.target.selectionStart); }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onScroll={onScroll}
        aria-describedby={describedBy}
        aria-autocomplete={mention ? "list" : undefined}
        aria-controls={controls}
        aria-activedescendant={activeDescendant}
      />
    </div>
  );
}));

const DraftMessageInput = memo(function DraftMessageInput({ value, onEdit, onCommit }: {
  value: string;
  onEdit: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  const lastValue = useRef(value);
  useEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    setText(value);
  }, [value]);
  return (
    <textarea
      value={text}
      onChange={(event) => { setText(event.target.value); onEdit(event.target.value); }}
      onBlur={(event) => onCommit(event.currentTarget.value)}
      maxLength={1500}
      rows={5}
    />
  );
});

/** Own state: ticking every second must not re-render the whole chat log (it mounts only while a reply is pending). */
function ElapsedTimer() {
  const t = useTranslations("leadSuiteChat");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const interval = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(interval);
  }, []);
  return <span className="ls-chat__elapsed" aria-hidden="true">{t("typingElapsed", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}</span>;
}

type QuotaChannel = "whatsapp" | "gmail";
type MessageQuotaState = { whatsapp: { used: number; limit: number }; gmail: { used: number; limit: number; period?: "day" | "month" }; ai?: { used: number; limit: number } | null; /** Enviados hoy por cuenta del negocio (todo el equipo), cuenta propia y topes del vendedor (lib/send-caps.ts). */ send?: SendUsageView };
/** 429 codes from the shared AI gate (lib/server/ai-daily-limit.ts). */
type AiLimitCode = "ai_daily_limit" | "ai_rate_limit";

function MessageQuotaMeter({ channel, used, limit, label, today, detail, description, compact = false, short, ringLabel }: {
  channel: QuotaChannel | "ai"; used: number; limit: number; label: string; today: ReactNode; detail?: string; description: string; compact?: boolean;
  /** Solo compacto: texto corto ("0/750") y etiqueta del anillo de lo restante; el CSS los muestra solo en móvil (<768px). */
  short?: string; ringLabel?: string;
}) {
  const Icon = channel === "whatsapp" ? SiWhatsapp : channel === "gmail" ? SiGmail : Sparkles;
  const progress = limit > 0 ? Math.min(100, Math.max(0, used / limit * 100)) : 0;
  const remaining = Math.max(0, limit - used);
  const level = remaining === 0 ? " is-empty" : remaining <= Math.max(1, Math.ceil(limit * 0.1)) ? " is-low" : "";
  return (
    <div className={`ls-chat__quota-meter is-${channel}${compact ? " is-compact" : ""}${level}`} title={compact ? (detail ? `${description}. ${detail}` : description) : undefined}>
      <div className="ls-chat__quota-label">
        <Icon aria-hidden="true" size={compact ? 14 : 16} />
        <span title={label}>{label}</span>
        {compact && short ? <strong><span className="ls-chat__quota-long">{today}</span><span className="ls-chat__quota-short">{short}</span></strong> : <strong>{today}</strong>}
        {compact && ringLabel ? <span className="ls-chat__quota-ring" role="img" aria-label={ringLabel} style={{ "--ring": `${limit > 0 ? Math.round(remaining / limit * 100) : 0}%` } as CSSProperties} /> : null}
      </div>
      <div className="ls-chat__quota-track" role="progressbar" aria-label={description} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
        <span style={{ width: `${progress}%` }} />
      </div>
      {detail ? <small className="ls-chat__quota-detail">{detail}</small> : null}
    </div>
  );
}

type ChatRole = "user" | "assistant";
type ChangeData = { channel?: ContactChannel; message?: string; contactedAt?: string; status?: ContactStatus; notes?: string };
type MentionLead = MentionLeadOption;
type PendingKind = "record_contact" | "update_contact" | "delete_contact" | "update_status" | "add_note" | "add_lead" | "analyze_pains" | "search_businesses" | "import_leads" | "import_contacts" | "send_email" | "send_email_batch" | "send_whatsapp_batch" | "create_meeting" | "update_commercial_profile" | "topup_batch" | "filter_batch" | "update_lead" | "unsave_saved_leads";
type ChangeExtra = Record<string, string | number>;
type ChatAction =
  | { type: "pending_change"; token: string; change: { kind: PendingKind; leadName: string; data: ChangeData; before?: ChangeData; extra?: ChangeExtra; review?: BatchReviewRow[]; autoAllowed?: false } }
  | { type: "custom_mcp_proposal"; proposalId: string; serverName: string; operation: string; arguments: Record<string, unknown>; sensitive?: boolean; autoAllowed?: false; result?: string; resultError?: boolean }
  | { type: "lead_candidates"; candidates: { name: string; category: string; city: string }[] }
  | { type: "message_suggestions"; leadId?: string; leadName: string; previouslyContacted?: boolean; sendChannels?: { whatsapp: boolean; email: boolean }; hasRecipient?: { whatsapp: boolean; email: boolean }; painSources?: Pain[]; messages: { channel: "whatsapp" | "email"; subject: string; text: string }[] }
  | { type: "message_model_choice"; models: { id: string; name: string }[] }
  | { type: "message_model_delete_confirmation"; id: string; name: string; preview: string }
  | { type: "google_connect" }
  | { type: "google_feature_connect"; feature: "gmail" }
  | { type: "whatsapp_connect" }
  | { type: "drive_file"; name: string; kind: "csv" | "text"; rows: number }
  /** Leadtita changed leads of this batch (enrichment): reload its card. */
  | { type: "batch_updated"; batchId: string }
  /** Client-only: shown after a confirmed search/import delivers a batch. */
  | { type: "batch_result"; kind: PendingKind; batchId: string; count: number; charged: number; tags: (Chip | string)[]; preview: LeadPreview[] };
/** Summary chip; `hint` = longer explanation shown on hover, keyboard focus or tap. */
type Chip = { label: string; hint?: string };
type LeadPreview = { id: string; name: string; phone: string; whatsapp: string; email: string; socialProfiles: string };
type ResultState = { download?: "xlsx" | "csv"; downloadError?: boolean; analyze?: "busy" | "done" | "error"; analyzed?: { analyzed: number; total: number; findings: number; skipped: number; limited: number; failed: number }; enrich?: "busy" | "done" | "error"; enriched?: number; enrichError?: string; save?: "busy" | "error"; saved?: number; wa?: "busy" | "done" | "error"; waCounts?: { verified: number; none: number; unknown: number }; waReplace?: "busy" | "done" | "error"; waReplaced?: { replaced: number; remaining: number }; waError?: "unavailable" | "notConnected" | "generic" };
/** A detected pain with its evidence (review quote or website note) when the analysis cites one. */
type PainSource = { label: string; quote: string; url: string };
type Pain = { tag: string; detail: string; sources: PainSource[] };
type Proposal = { variant: string; service: string; message: string };
type LeadPainState = { status: "busy" | "done" | "error"; pains?: Pain[]; proposals?: Proposal[] };
const SOCIAL_PILLS: { id: SocialNetwork; label: string; Icon: IconType }[] = [
  { id: "facebook", label: "Facebook", Icon: FaFacebook },
  { id: "instagram", label: "Instagram", Icon: FaInstagram },
  { id: "youtube", label: "YouTube", Icon: FaYoutube },
  { id: "linkedin", label: "LinkedIn", Icon: FaLinkedin },
];
/** Website for display and linking via the shared helpers (no tracking params, never a data-source name in the label). */
function cleanWebsite(raw: string): { href: string; label: string } | null {
  const href = cleanWebsiteUrl(raw);
  return href ? { href, label: displayWebsite(raw) } : null;
}

/** One lead row in the result card and the batch modal (from the confirm preview or the full /api/leads list). */
/** enriched: the email/social enrichment already ran on this lead. analyzed: the pain analysis ran, even if it found nothing. */
type RowLead = { id: string; name: string; phone: string; whatsapp: string; email: string; socialProfiles: string; category: string; address: string; website: string; websiteKnown: boolean; pains: Pain[]; proposals: Proposal[]; enriched: boolean; analyzed: boolean; saved: boolean; whatsappStatus: "" | "verified" | "none" };
const rowFromPreview = (lead: LeadPreview): RowLead => ({ ...lead, category: "", address: "", website: "", websiteKnown: false, pains: [], proposals: [], enriched: false, analyzed: false, saved: false, whatsappStatus: "" });
/** Lead rows: the container (@container on the list) decides the layout, not the viewport. >= 40rem: dense table-like row with a fixed action column; below: stacked card with a full-width, touch-sized action bar. */
const ROW_BTN = "inline-flex items-center justify-center gap-1.5 rounded-xl border border-(--line) bg-(--paper) text-[13px] font-semibold leading-tight text-(--ink) transition-colors hover:not-disabled:border-(--lime-dark) hover:not-disabled:bg-[color-mix(in_srgb,var(--lime)_20%,var(--paper))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950) disabled:cursor-default disabled:opacity-70 @[40rem]:rounded-lg @[40rem]:text-xs";
const ROW_TXT_BTN = `${ROW_BTN} min-h-11 min-w-0 px-3 @[40rem]:min-h-8 @[40rem]:px-2.5`;
const ROW_LINK = "inline-flex min-w-0 items-center gap-1.5 text-(--ash-800) no-underline [overflow-wrap:anywhere] hover:text-(--ink) hover:underline hover:underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950)";

/** Old analyses stored the internal website-audit instruction as the WEB source text: never show it as a quote. */
const LEGACY_WEB_TEXT = new Set([
  "Auditar esta pagina por SEO visible, rendimiento percibido, optimizacion, UX/UI y originalidad del contenido y diseno.",
  "Audit this page for visible SEO, perceived performance, optimization, UX/UI, and originality of content and design.",
]);
const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

/** Pains (with their sources: label, real quote, link) and proposals of an analyzed lead. */
function painsOf(lead: Pick<Lead, "pain_points" | "pain_points_detail">): { pains: Pain[]; proposals: Proposal[] } {
  const detail = lead.pain_points_detail;
  const tags = detail?.tags?.length ? detail.tags : (lead.pain_points ?? "").split(";").map((tag) => tag.trim()).filter(Boolean);
  const pains = tags.slice(0, 4).map((tag) => {
    const finding = detail?.findings?.length ? findingsForTag(detail.findings, tags, tag)[0] : undefined;
    const sources = (finding?.sources ?? []).slice(0, 3).map((source) => {
      const quote = source.text?.trim() ?? "";
      return {
        // Review labels carry the raw ISO date ("…, 2026-05-08T15:15:53Z"): keep the day only.
        label: (source.label?.trim() ?? "").replace(/(\d{4}-\d{2}-\d{2})T[\d:.]+Z?/, "$1"),
        quote: quote && !LEGACY_WEB_TEXT.has(quote) ? clip(quote, 280) : "",
        // Lead data is untrusted: only http(s) links.
        url: /^https?:\/\//i.test(source.url ?? "") ? source.url : "",
      };
    }).filter((source) => source.label || source.quote || source.url);
    return { tag, detail: clip(finding?.detail?.trim() ?? "", 280), sources };
  });
  const proposals = (detail?.proposals ?? []).slice(0, 2).map(({ variant, service, message }) => ({ variant, service, message }));
  return { pains, proposals };
}
/** WhatsApp check failure (see checkWhatsApp): 503 worker down, 409 no linked WhatsApp (connecting one fixes it). */
const waErrorOf = (error: unknown): NonNullable<ResultState["waError"]> => error instanceof Error && (error.message === "unavailable" || error.message === "notConnected") ? error.message : "generic";

const rowFromLead = (lead: Lead): RowLead => ({
  id: lead.id,
  name: lead.name,
  phone: lead.phone ?? "",
  whatsapp: lead.whatsapp ?? "",
  email: lead.email ?? "",
  socialProfiles: lead.social_profiles ?? "",
  category: lead.category ?? "",
  address: lead.address || "",
  // Only http(s) links are rendered (lead data is untrusted); cleanWebsite drops tracking params.
  website: cleanWebsiteUrl(lead.website),
  websiteKnown: true,
  ...painsOf(lead),
  enriched: Boolean(lead.enrichment_detail?.status || lead.enrichment?.trim()),
  // Completed analyses with no findings are still final and should display "Sin datos".
  analyzed: lead.pain_points_detail?.status === "completed" || lead.pain_points_detail?.status === "no_data" || Boolean(lead.pain_points?.trim()),
  saved: Boolean(lead.saved_at),
  whatsappStatus: lead.whatsapp_status ?? "",
});

type AnalysisProgressEvent = { leadId: string; leadName: string; state: "started" | "finished"; completed: number; total: number };
async function readAnalysisPayload<T>(response: Response, onProgress?: (event: AnalysisProgressEvent) => void): Promise<T> {
  if (response.headers.get("content-type")?.includes("application/x-ndjson") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let result: T | null = null;
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as { type: string; status?: number; body?: T & { error?: string }; leadId?: string; leadName?: string; state?: "started" | "finished"; completed?: number; total?: number };
        if (event.type === "progress" && event.leadId && event.leadName && event.state) onProgress?.({ leadId: event.leadId, leadName: event.leadName, state: event.state, completed: event.completed ?? 0, total: event.total ?? 0 });
        if (event.type === "result") {
          if ((event.status ?? 500) >= 400) throw new Error(event.body?.error || "analysis_failed");
          result = event.body ?? null;
        }
      }
      if (done) break;
    }
    if (result === null) throw new Error("analysis_failed");
    return result;
  }
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "analysis_failed");
  return payload;
}

/** Batch table for a batch id: opens the batch in Lead Suite > Leads > Lotes. */
const batchHref = (_kind: PendingKind, batchId: string) => `/lead-suite?tab=leads&view=lotes&batch=${encodeURIComponent(batchId)}`;
/** WhatsAppContact expects an international number; a wa.me link carries the digits. */
const whatsappPhone = (lead: Pick<LeadPreview, "phone" | "whatsapp">) => lead.phone || (lead.whatsapp.match(/(\d{8,15})/)?.[1] ? `+${lead.whatsapp.match(/(\d{8,15})/)![1]}` : "");
const RESULT_KINDS: PendingKind[] = ["search_businesses", "import_leads", "topup_batch"];
type ConfirmedSummary = { batchId?: string; delivered?: number; charged?: number; tags?: string[]; created?: boolean | number; skipped?: number; failed?: number; queued?: number; refs?: string[]; queuedRefs?: string[]; invalidRefs?: { ref: string; reason: string }[]; preview?: LeadPreview[]; calendarUrl?: string; serviceOffering?: string; commercialSectors?: string; limitReached?: boolean; limitCode?: string; scheduled?: number; sendAt?: string; missing?: number; round?: number; kept?: number; discarded?: number; refunded?: number; unsaved?: number; skippedOwned?: number; alreadyRegisteredNote?: string };
const SPEND_KINDS: PendingKind[] = ["search_businesses", "analyze_pains", "topup_batch"];
/** Confirmed cards that send a proposal to a lead (Meta Pixel FirstOutreach). */
const OUTREACH_KINDS: PendingKind[] = ["send_email", "send_email_batch", "send_whatsapp_batch"];
/** Lead fields update_lead can change (the card shows one chip per changed field). */
const LEAD_EDIT_FIELDS = ["name", "phone", "email", "website", "category", "address"] as const;
type AttachmentKind = "image" | "pdf" | "text" | "csv";
/** Extracted by /api/lead-suite/chat/attachments; sent back with the conversation (the server re-validates it). */
type AttachmentContext = { name: string; kind: AttachmentKind; size: number; text: string; truncated: boolean; csv?: { totalRows: number; rows: unknown[] } & Record<string, unknown>; preview?: { headers: string[]; rows: string[][] }; restored?: boolean };
type AttachmentChip = { id: number; name: string; size: number; status: "uploading" | "ready" | "error"; error?: string; context?: AttachmentContext };
type McpProposal = Extract<ChatAction, { type: "custom_mcp_proposal" }>;
type ChatMessage = { id: number; role: ChatRole; content: string; actions?: ChatAction[]; attachments?: AttachmentContext[]; leadMentions?: LeadMentionSpan[]; progress?: ToolProgressItem[]; at?: number; hidden?: boolean; notice?: string };
type DraftReplacement = { messageId: number; actionIndex: number; draftIndex: number; leadId: string; channel: "whatsapp" | "email" };
type SendFailure = "mcp_schema" | "ai_unavailable" | "error" | "member_cap" | "session" | "rate" | "service" | "offline" | "busy" | "result_too_large" | "too_many_actions" | "result_invalid" | "invalid_request";
type FailedRequest = { history: ChatMessage[]; turnId: string; reason: SendFailure; servers?: string };
const CONFIRM_ERRORS = ["memberCap", "session", "rate", "service", "creditBusy", "gmailQuota", "whatsappUnavailable", "invalid", "invalidSendAt", "scheduleLimit", "whatsappMonthlyLimit"] as const;
/** Send cards that can go to "Programados" instead of out now. */
const SCHEDULABLE_KINDS: PendingKind[] = ["send_email", "send_email_batch", "send_whatsapp_batch"];
const DRAFT_SEND_ERRORS = ["needs_gmail", "needs_whatsapp", "recipient_missing", "lead_not_found", "unauthorized"] as const;
/** fetch() rejects with a TypeError when the network is down (wording differs per browser). */
const isOffline = (error: unknown) => (typeof navigator !== "undefined" && !navigator.onLine) || (error instanceof TypeError && /fetch|network|load failed/i.test(error.message));

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".png,.jpg,.jpeg,.webp,.pdf,.md,.markdown,.txt,.csv,image/png,image/jpeg,image/webp,application/pdf,text/csv,text/markdown,text/plain";
const acceptedFile = (file: File) => /\.(png|jpe?g|webp|pdf|md|markdown|txt|csv)$/i.test(file.name) || /^image\/(png|jpeg|webp)$/.test(file.type);
const KIND_ICON = { image: ImageIcon, pdf: FileText, text: FileText, csv: Sheet } as const;
const ACTION_ICON = {
  record_contact: MessageSquarePlus,
  update_contact: PencilLine,
  delete_contact: Trash2,
  update_status: Tag,
  add_note: StickyNote,
  add_lead: UserPlus,
  analyze_pains: Sparkles,
  search_businesses: Search,
  import_leads: FileUp,
  import_contacts: ListPlus,
  send_email: Send,
  send_email_batch: Mails,
  send_whatsapp_batch: MessagesSquare,
  create_meeting: CalendarPlus,
  update_commercial_profile: BriefcaseBusiness,
  topup_batch: PackagePlus,
  filter_batch: Filter,
  update_lead: UserPen,
  unsave_saved_leads: Bookmark,
} as const;
/** Pixels from the bottom that still count as "reading the latest message". */
const STICK_TO_BOTTOM_PX = 80;
/** Message time, taken in event handlers (never during render). */
const timestamp = () => Date.now();
/** Narrow screens get the short placeholder so it fits on one line. */
const NARROW_QUERY = "(max-width: 640px)";
const subscribeNarrow = (onChange: () => void) => {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
type CardState = "busy" | "done" | "cancelled" | "error" | "no_credits" | "expired" | "needs_gmail" | "needs_whatsapp";
/** Cards whose content the user can edit before confirming (their own email draft / meeting). */
const EDITABLE_KINDS: PendingKind[] = ["send_email", "create_meeting"];
/** The "?" button in the page corner asks LeadtitaVideo to open the tutorial video. */
export const LEADTITA_TOUR_EVENT = "leadta:leadtita-tour";
/** Batch sends show every recipient and message for review before confirming. */
const BATCH_SEND_KINDS: PendingKind[] = ["send_email_batch", "send_whatsapp_batch"];
/** ISO → value for <input type="datetime-local"> in the viewer's zone. */
const toLocalInput = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const MAX_HISTORY = 25;
/** 8 lines of 22px; keep in sync with .ls-chat__composer textarea max-height. */
const COMPOSER_MAX_HEIGHT = 176;

/** Payload for /api/lead-suite/chat: only the 5 most recent attachments travel (the server enforces the same cap). */
function withRecentAttachments(history: ChatMessage[]) {
  let budget = MAX_FILES;
  return history.slice().reverse().map(({ role, content, attachments, hidden }) => {
    // The table preview is UI-only: undefined drops it from the JSON payload.
    // Sessions saved before attachments kept their text restore them empty (`restored`): nothing to send.
    const kept = (attachments ?? []).filter((attachment) => !attachment.restored && attachment.text).slice(0, Math.max(0, budget)).map((attachment) => ({ ...attachment, preview: undefined }));
    budget -= kept.length;
    // `hidden` marks an external MCP result fed back as a user turn: the server treats it as untrusted data.
    return { role, content, ...(kept.length ? { attachments: kept } : {}), ...(role === "user" && hidden ? { hidden: true } : {}) };
  }).reverse();
}
const MAX_CHARS = 2000;

/** One hidden user turn with every MCP result of a batch: header + body each (cut with a marker over its share), a single footer, <= MAX_MCP_FOLLOWUP_CHARS (what the server accepts for MCP results). */
/** What the model reads when a tool ran but its response exceeded the 16 MiB cap (the output never reached the chat). */
const MCP_RESPONSE_TOO_LARGE_NOTE = "La herramienta se ejecutó, pero su respuesta superó el límite de 16 MiB y no se pudo traer; no hay datos para analizar. Decile al usuario que fue por el tamaño y sugerile una consulta más acotada (filtros, menos campos o la página siguiente). No repitas la misma llamada.";

function mcpFollowUpContent(results: { header: string; body: string }[]) {
  const fixed = results.reduce((total, item) => total + item.header.length, 0) + (results.length - 1) * 2 + MCP_RESULT_FOOTER.length;
  const budget = Math.max(0, Math.min(MAX_MCP_RESULT_CHARS, Math.floor((MAX_MCP_FOLLOWUP_CHARS - fixed) / results.length)));
  return results.map((item) => item.header + truncateWithMarker(item.body, budget)).join("\n\n") + MCP_RESULT_FOOTER;
}


type ConversationExtra = { cards: Record<string, string>; results: Record<string, ResultState>; leadPains: Record<string, LeadPainState> };
type Conversation = StoredConversation<ChatMessage, ConversationExtra>;
const SETTLED = new Set(["done", "cancelled", "stale", "expired"]);

/** Expiry of a signed card token ("<base64url payload>.<sig>"); 0 when unreadable (treated as expired). */
function tokenExpiry(token: string) {
  try {
    const body = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(body + "=".repeat((4 - (body.length % 4)) % 4))) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp : 0;
  } catch {
    return 0;
  }
}

/**
 * What gets stored: attachments keep what the model reads (text + CSV columns, not the CSV rows, which only the import
 * tools use and can be large), and settled cards drop their (possibly large) signed token.
 * Pending cards keep the token so they can still be confirmed after a reload while it is valid.
 */
function toStored(messages: ChatMessage[], cards: Record<string, string>) {
  const storedCards: Record<string, string> = {};
  const stored = messages.map((message) => ({
    ...message,
    ...(message.attachments ? { attachments: message.attachments.map((attachment) => ({ ...attachment, ...(attachment.csv ? { csv: { ...attachment.csv, rows: [] } } : {}) })) } : {}),
    ...(message.actions ? {
      actions: message.actions.map((action, index) => {
        if (action.type === "custom_mcp_proposal") {
          const state = cards[action.proposalId];
          if (state) storedCards[action.proposalId] = state;
          return action;
        }
        if (action.type !== "pending_change") return action;
        const state = cards[action.token];
        const token = state && SETTLED.has(state) ? `settled-${message.id}-${index}` : action.token;
        if (state) storedCards[token] = state;
        return { ...action, token };
      }),
    } : {}),
  }));
  return { messages: stored, cards: storedCards };
}

/** Restored pending cards whose token already expired can't run anymore: show them as expired. */
function restoredCards(messages: ChatMessage[], cards: Record<string, string>, now: number) {
  const next: Record<string, string> = { ...cards };
  for (const message of messages) {
    for (const action of message.actions ?? []) {
      if (action.type === "custom_mcp_proposal") {
        if (next[action.proposalId] === "busy") delete next[action.proposalId];
        continue;
      }
      if (action.type !== "pending_change" || SETTLED.has(next[action.token] ?? "")) continue;
      if (action.token.startsWith("settled-") || tokenExpiry(action.token) <= now) next[action.token] = "expired";
      else if (next[action.token] === "busy") delete next[action.token];
    }
  }
  return next;
}

const titleOf = (messages: ChatMessage[]) => (messages.find((message) => message.role === "user")?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 60);


// ───────── Message list: each message is a memoized component so an update only re-renders the message that changed ─────────
type ChatT = ReturnType<typeof useTranslations<"leadSuiteChat">>;

/** Translated one-liner of a tool progress item. */
const progressCopyOf = (t: ChatT, item: ToolProgressItem) => {
  if (item.status === "running") return item.label;
  if (item.status === "failed") return t("toolProgress.failed", { label: item.label.replace(/…$/, "") });
  if (/dolores|pain points/i.test(item.label)) return t("toolProgress.analysisDone");
  if (/contexto|context/i.test(item.label)) return t("toolProgress.memoryDone");
  return t("toolProgress.done", { label: item.label.replace(/â€¦$|…$/u, "").replace(/[.!]+$/u, "") });
};
const keywordsOf = (extra: ChangeExtra) => String(extra.keywords ?? "").split(/\n|, /).map((keyword) => keyword.trim()).filter(Boolean);
const formatTimeOf = (locale: string, iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
};
const formatClock = (locale: string, at: number) => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/** "District, Province, Country" of a search card, without repeated parts. */
const placeOf = (extra: ChangeExtra) => {
  const seen = new Set<string>();
  return [extra.district, extra.province, extra.country].map((part) => String(part ?? "").trim()).filter((part) => {
    const key = part.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(", ");
};

/** Short, scannable action title: what will happen and to what. */
const actionTitleOf = (t: ChatT, kind: PendingKind, leadName: string, extra: ChangeExtra) => {
  const place = placeOf(extra);
  return t(`titles.${kind}`, {
    lead: leadName,
    file: leadName,
    count: Number(extra.count ?? extra.toCreate ?? extra.toRecord ?? 0),
    query: String(extra.label ?? keywordsOf(extra)[0] ?? extra.query ?? ""),
    place: place || String(extra.location ?? ""),
    hasPlace: place || extra.location ? "yes" : "no",
    hasQuery: extra.label || keywordsOf(extra)[0] ? "yes" : "no",
    missing: Number(extra.missing ?? 0),
  });
};

/** "Teléfono empieza con +56", "Sin web": one custom search/batch filter as a chip label. */
const ruleLabelOf = (t: ChatT, rule: LeadRule) => rule.op === "empty" || rule.op === "not_empty"
  ? t(`rules.${rule.op}.${rule.field}`)
  : t(`rules.${rule.op}`, { field: t(`rules.fields.${rule.field}`), value: rule.value });

/** Search filters and import counts as chips instead of a label/value table. */
const actionTagsOf = (t: ChatT, kind: PendingKind, extra: ChangeExtra): Chip[] => {
  const rules = (parseLeadRules(extra.rules) ?? []).map((rule) => ({ label: ruleLabelOf(t, rule) }));
  if (kind === "search_businesses" || kind === "topup_batch") {
    const presence = (["website", "phone", "email"] as const).flatMap((key) => (extra[key] === "with" || extra[key] === "without"
      ? [{ label: t(`filters.${key}.${extra[key]}`), hint: t(`filters.hints.${key}.${extra[key]}`) }]
      : []));
    return [
      ...presence,
      ...rules,
    ];
  }
  if (kind === "filter_batch") {
    return [
      { label: t("batchFilter.kept", { n: Number(extra.kept ?? 0) }) },
      { label: t("batchFilter.discarded", { n: Number(extra.discarded ?? 0) }) },
      ...(Number(extra.refund) > 0 ? [{ label: t("batchFilter.refund", { n: Number(extra.refund) }) }] : []),
      ...rules,
    ];
  }
  if (kind === "update_lead") {
    return LEAD_EDIT_FIELDS.filter((key) => key in extra).map((key) => {
      const value = String(extra[key] ?? "").trim();
      const field = t(`rules.fields.${key}`);
      return { label: value ? t("leadEdit.set", { field, value: key === "website" ? cleanWebsite(value)?.label ?? value : value }) : t("leadEdit.clear", { field }) };
    });
  }
  if (kind === "update_commercial_profile") {
    return [
      extra.serviceOffering ? t("filters.service", { service: String(extra.serviceOffering) }) : "",
      extra.commercialSectors ? t("filters.sectors", { sectors: String(extra.commercialSectors) }) : "",
    ].filter(Boolean).map((label) => ({ label }));
  }
  if (kind === "analyze_pains" && extra.focus) return [{ label: t("filters.focus", { focus: String(extra.focus) }) }];
  if (kind === "add_lead") return (["category", "city", "phone", "email", "website"] as const).map((key) => ({ label: key === "website" ? cleanWebsite(String(extra[key] ?? ""))?.label ?? "" : String(extra[key] ?? "") })).filter((chip) => chip.label);
  if (kind === "import_leads") {
    return [
      t("importTags.toCreate", { n: Number(extra.toCreate ?? 0) }),
      Number(extra.duplicates) ? t("importTags.duplicates", { n: Number(extra.duplicates) }) : "",
      Number(extra.invalid) ? t("importTags.invalid", { n: Number(extra.invalid) }) : "",
      extra.target ? t(`targets.${extra.target}`) : "",
    ].filter(Boolean).map((label) => ({ label }));
  }
  if (kind === "import_contacts") {
    return [
      t("importTags.toRecord", { n: Number(extra.toRecord ?? 0) }),
      Number(extra.doubtfulCount) ? t("importTags.doubtful", { n: Number(extra.doubtfulCount) }) : "",
      Number(extra.unmatched) ? t("importTags.unmatched", { n: Number(extra.unmatched) }) : "",
    ].filter(Boolean).map((label) => ({ label }));
  }
  return [];
};

/** "Programar" time of a send card (null = send now); cards without an entry use the time Leadtita proposed, if any. */
const scheduleFor = (scheduleAt: Record<string, string | null>, token: string, extra: ChangeExtra) => (token in scheduleAt ? scheduleAt[token] : extra.sendAt ? String(extra.sendAt) : null);
/** Fields of an email/meeting card: what Leadtita proposed plus the edits the person made. */
const editFor = (edits: Record<string, string | boolean> | undefined, extra: ChangeExtra) => ({
  to: String(extra.to ?? ""), subject: String(extra.subject ?? ""), body: String(extra.body ?? ""),
  start: toLocalInput(String(extra.start ?? "")), durationMinutes: String(extra.durationMinutes ?? 30), title: String(extra.title ?? ""),
  invite: Boolean(extra.attendee),
  ...edits,
});
const reviewFor = (reviews: Record<string, BatchReviewState>, token: string, rows: BatchReviewRow[]) => reviews[token] ?? initialBatchReview(rows);

/** Rows built from a card's preview: cached per preview array so the row objects keep their identity between renders. */
const previewRowsCache = new WeakMap<LeadPreview[], RowLead[]>();
const previewRows = (preview: LeadPreview[]) => {
  let rows = previewRowsCache.get(preview);
  if (!rows) { rows = preview.map(rowFromPreview); previewRowsCache.set(preview, rows); }
  return rows;
};
/** The open pain popover id when it belongs to this lead (so only that row re-renders when it opens). */
const painIdFor = (popId: string | null, leadId: string) => (popId && leadId && popId.startsWith(`ls-chat-pain-${leadId}-`) ? popId : null);

/** Everything the message components call. Built each render of the chat but exposed through a stable object (see useStableApi). */
type ChatApi = {
  cancel(token: string): void;
  confirm(token: string, kind: PendingKind, leadName: string, tags: Chip[]): Promise<void>;
  confirmCustomMcp(action: McpProposal, messageId: number): Promise<void>;
  deleteMessageModel(action: Extract<ChatAction, { type: "message_model_delete_confirmation" }>, cardKey: string): Promise<void>;
  cancelMessageModelDelete(cardKey: string): void;
  previewFile(attachment: AttachmentContext): void;
  removeKeyword(token: string, keyword: string): void;
  editCard(token: string, key: string, value: string | boolean): void;
  changeReview(token: string, next: BatchReviewState): void;
  changeSchedule(token: string, next: string | null): void;
  download(batchId: string, format: "xlsx" | "csv"): Promise<void>;
  saveBatchLeads(batchId: string, leadIds: string[] | undefined, rows: RowLead[]): Promise<void>;
  unsaveBatchLeads(batchId: string, rows: RowLead[]): Promise<void>;
  askAnalyze(batchId: string, leadId?: string): void;
  enrich(batchId: string, leadId?: string): Promise<void>;
  checkWhatsApp(batchId: string): Promise<void>;
  replaceNoWhatsApp(batchId: string): Promise<void>;
  toggleDraftBatchPicker(batchId: string): void;
  draftBatchMessages(batchId: string, tags: (Chip | string)[], rows: RowLead[], channel: "whatsapp" | "email"): void;
  openBatch(batchId: string, kind: PendingKind, count: number): void;
  chooseModel(key: string, value: string): void;
  setNewModelText(key: string, text: string): void;
  setModelChoiceError(key: string, failed: boolean): void;
  addModelToCache(model: { id: string; text: string; name?: string }): void;
  send(text: string, overrides?: { mode?: LeadtitaMode; salesChannel?: LeadtitaSalesChannel; messageModelId?: string | null; messageModelChoiceMade?: boolean }): void;
  copyDraft(key: string, text: string, subject: string): void;
  toggleDraftEditing(key: string): void;
  toggleRegeneration(key: string): void;
  setRegenerationGuide(key: string, guide: string): void;
  closeRegeneration(key: string): void;
  regenerateDraft(action: Extract<ChatAction, { type: "message_suggestions" }>, message: ChatMessage, actionIndex: number, draftIndex: number, channel: "whatsapp" | "email", key: string): void;
  updateDraftEdit(key: string, value: string): void;
  commitDraftEdit(key: string, value: string): void;
  prepareDraftSend(action: Extract<ChatAction, { type: "message_suggestions" }>, draftMessage: { channel: "whatsapp" | "email"; subject: string; text: string }, key: string): Promise<void>;
  toggleMessageModel(key: string, text: string): Promise<void>;
  prepareBatchDraftSend(drafts: { action: Extract<ChatAction, { type: "message_suggestions" }>; leadId: string; draftMessage: { channel: "whatsapp" | "email"; subject: string; text: string }; key: string }[], messageId: number): Promise<void>;
  syncWhatsAppBatch(items: { leadId: string; ref: string; message: string }[], messageId: number): Promise<void>;
  toggleLeadSaved(batchId: string, lead: RowLead): Promise<void>;
  togglePainPop(anchor: HTMLElement, id: string, pain: Pain, open: boolean): void;
  openProposal(lead: { id: string; name: string; pains: Pain[]; proposals: Proposal[] }): void;
  showTip(anchor: HTMLElement, id: string, text: string): void;
  hideTip(id: string): void;
  closeTip(): void;
};

/** Stable identity for an object of handlers that close over the latest render (useEvent pattern): memoized children never see it change. */
function useStableApi<T extends object>(impl: T): T {
  const latest = useRef(impl);
  useLayoutEffect(() => { latest.current = impl; });
  return useMemo(() => new Proxy({} as T, {
    get: (_target, key) => (typeof key !== "string" || key === "then" ? undefined : (...args: unknown[]) => (latest.current as Record<string, (...rest: unknown[]) => unknown>)[key](...args)),
  }), []);
}

const tipHandlers = (api: ChatApi, openId: string | null, id: string, text: string) => ({
  "aria-describedby": openId === id ? id : undefined,
  onMouseEnter: (event: { currentTarget: HTMLElement }) => api.showTip(event.currentTarget, id, text),
  onMouseLeave: () => api.hideTip(id),
  onFocus: (event: { currentTarget: HTMLElement }) => api.showTip(event.currentTarget, id, text),
  onBlur: () => api.hideTip(id),
  // Touch: tap toggles.
  onClick: (event: { currentTarget: HTMLElement }) => (openId === id ? api.closeTip() : api.showTip(event.currentTarget, id, text)),
});

function ChipList({ chips, scope, openTipId, api }: { chips: (Chip | string)[]; scope: string; openTipId: string | null; api: ChatApi }) {
  const t = useTranslations("leadSuiteChat");
  return (
    <ul className="ls-chat__tags" aria-label={t("summary")}>
      {chips.map((raw, index) => {
        const chip = typeof raw === "string" ? { label: raw } : raw;
        const id = `${scope}-tip-${index}`;
        if (!chip.hint) return <li key={`${chip.label}-${index}`}>{chip.label}</li>;
        return (
          <li key={`${chip.label}-${index}`} className="ls-chat__tag-tip-item">
            <button type="button" className={`ls-chat__tag-tip${openTipId === id ? " is-open" : ""}`} {...tipHandlers(api, openTipId, id, chip.hint)}>
              {chip.label}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Finding + its sources: label ("Reseña, 4/5", "Sitio web del negocio"), real quote if any, link when there is a URL. */
function PainSources({ pain }: { pain: Pain }) {
  const t = useTranslations("leadSuiteChat");
  return (
    <div className="ls-chat__sources">
      {pain.detail ? <p className="ls-chat__source-detail">{pain.detail}</p> : null}
      {pain.sources.length ? (
        <ul aria-label={t("result.sources")}>
          {pain.sources.map((source, index) => (
            <li key={`${source.label}-${index}`}>
              {source.label ? <span className="ls-chat__source-label">{source.label}</span> : null}
              {source.quote ? <q>{source.quote}</q> : null}
              {source.url ? <a href={source.url} target="_blank" rel="noreferrer">{t("result.viewSource")}<ArrowUpRight aria-hidden="true" size={13} /></a> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type LeadRowProps = {
  lead: RowLead;
  batchId: string;
  pains: LeadPainState | undefined;
  enrichState: "busy" | "error" | undefined;
  saving: boolean;
  openPainId: string | null;
  api: ChatApi;
};

/** One lead of a result card (also used by the "see more" modal). Memoized: only the row whose lead or state changed re-renders. */
const LeadRow = memo(function LeadRow({ lead, batchId, pains, enrichState, saving, openPainId, api }: LeadRowProps) {
  const t = useTranslations("leadSuiteChat");
  const phone = whatsappPhone(lead);
  const socials = SOCIAL_PILLS.flatMap(({ id, label, Icon }) => {
    const url = getSocialProfileUrl(lead.socialProfiles, id);
    return url ? [{ id, label, Icon, url }] : [];
  });
  const website = lead.website ? cleanWebsite(lead.website) : null;
  const found = pains?.status === "done" ? pains.pains ?? [] : lead.pains;
  const proposals = pains?.status === "done" ? pains.proposals ?? [] : lead.proposals;
  const analyzed = pains?.status === "done" || lead.analyzed || lead.pains.length > 0;
  return (
    <li className="mb-2.5 grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-(--line) bg-(--paper) p-3.5 last:mb-0 @[40rem]:mb-0 @[40rem]:grid-cols-[minmax(0,1fr)_auto] @[40rem]:items-center @[40rem]:gap-x-5 @[40rem]:gap-y-2 @[40rem]:rounded-none @[40rem]:border-0 @[40rem]:border-b @[40rem]:bg-transparent @[40rem]:px-3 @[40rem]:py-2.5 @[40rem]:transition-colors @[40rem]:first:border-t @[40rem]:hover:bg-(--ash-50) @[40rem]:hover:shadow-[inset_2px_0_0_var(--lime-dark)] @[40rem]:focus-within:bg-(--ash-50)">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="ls-chat__result-name flex min-w-0 flex-col gap-0.5 @[40rem]:flex-row @[40rem]:flex-wrap @[40rem]:items-baseline @[40rem]:gap-x-2">
          <strong className="text-base font-bold leading-snug text-(--ink) [overflow-wrap:anywhere] @[40rem]:text-[15px] @[40rem]:leading-5 @[40rem]:font-semibold">{lead.name}</strong>
          {lead.category ? <small className="text-[12.5px] text-(--muted) [overflow-wrap:anywhere]">{lead.category}</small> : null}
        </span>
        <div className="ls-chat__result-contact flex min-w-0 flex-col gap-1.5 text-[13px] leading-5 text-(--ash-700) @[40rem]:flex-row @[40rem]:flex-wrap @[40rem]:items-center @[40rem]:gap-x-4 @[40rem]:gap-y-1 @[40rem]:text-[12.5px]">
          {phone ? <span className="compact-phone text-[13px] font-semibold"><FaWhatsapp aria-hidden="true" /><WhatsAppContact phone={phone} />{lead.whatsappStatus === "verified" ? <span role="img" aria-label={t("result.waVerified")} title={t("result.waVerified")} className="inline-flex size-4 flex-none items-center justify-center rounded-full bg-[linear-gradient(135deg,#8b5cf6,#38bdf8,#34d399)] text-white"><Check aria-hidden="true" size={10} strokeWidth={3.5} /></span> : null}</span> : null}
          {lead.whatsappStatus === "none" ? <span className="text-(--muted)" role="status">{t("result.waNone")}</span> : null}
          {lead.email ? <a className={ROW_LINK} href={`mailto:${lead.email}`}><Mail className="flex-none text-(--ash-500)" aria-hidden="true" size={14} />{lead.email}</a> : null}
          {website ? (
            <a className={ROW_LINK} href={website.href} target="_blank" rel="noreferrer" aria-label={t("result.openWebsite", { lead: lead.name })}><Globe className="flex-none text-(--ash-500)" aria-hidden="true" size={14} />{website.label}</a>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-(--muted)"><Globe className="flex-none" aria-hidden="true" size={14} />{t(lead.websiteKnown ? "result.noWebsite" : "result.websiteUnknown")}</span>
          )}
          {socials.length ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {socials.map(({ id, label, Icon, url }) => (
                <a className={`social-pill is-${id}`} key={id} href={url} target="_blank" rel="noreferrer" title={url}><Icon aria-hidden="true" /><span>{label}</span></a>
              ))}
            </span>
          ) : null}
          {!phone && !lead.email && !socials.length && !website ? <span>{t("result.noContact")}</span> : null}
        </div>
      </div>
      {lead.id ? (
        <div className="flex items-stretch gap-2 @[40rem]:grid @[40rem]:grid-cols-[8rem_10.5rem_2rem] @[40rem]:justify-self-end @[40rem]:gap-1.5">
          {!lead.enriched ? (
            <button type="button" data-slot="enrich" className={`${ROW_TXT_BTN} flex-1 @[40rem]:col-start-1 @[40rem]:row-start-1`} onClick={() => void api.enrich(batchId, lead.id)} disabled={enrichState === "busy"} aria-label={t("result.enrichLead", { lead: lead.name })}>
              {enrichState === "busy" ? <LoaderCircle className="ls-chat__spin flex-none text-(--lime-dark)" aria-hidden="true" size={15} /> : <AtSign className="flex-none text-(--lime-dark)" aria-hidden="true" size={15} />}
              <span className="@[40rem]:truncate">{enrichState === "busy" ? t("result.enriching") : enrichState === "error" ? t("result.enrichRetry") : t("result.enrich")}</span>
            </button>
          ) : null}
          {pains?.status === "busy" ? (
            <button type="button" data-slot="analyze" className={`${ROW_TXT_BTN} flex-[1.4] @[40rem]:col-start-2 @[40rem]:row-start-1`} disabled aria-label={t("result.analyzeLead", { lead: lead.name })}>
              <LoaderCircle className="ls-chat__spin flex-none text-(--lime-dark)" aria-hidden="true" size={15} /><span className="@[40rem]:truncate">{t("result.analyzing")}</span>
            </button>
          ) : analyzed ? (
            <span data-slot="analyze" className={`inline-flex min-h-11 min-w-0 flex-[1.4] items-center justify-center gap-1.5 rounded-xl bg-(--ash-50) px-3 text-[13px] font-semibold @[40rem]:col-start-2 @[40rem]:row-start-1 @[40rem]:min-h-8 @[40rem]:justify-start @[40rem]:bg-transparent @[40rem]:px-1 @[40rem]:text-xs ${found.length ? "text-(--ash-700)" : "font-medium text-(--muted)"}`} role="status">
              {found.length ? <Check className="flex-none text-(--lime-dark)" aria-hidden="true" size={15} /> : null}<span>{found.length ? t("result.analyzedOne") : t("result.noPainData")}</span>
            </span>
          ) : (
            <button type="button" data-slot="analyze" className={`${ROW_TXT_BTN} flex-[1.4] @[40rem]:col-start-2 @[40rem]:row-start-1`} onClick={() => api.askAnalyze(batchId, lead.id)} aria-label={t("result.analyzeLead", { lead: lead.name })}>
              {pains?.status === "error" ? <RotateCcw className="flex-none text-(--lime-dark)" aria-hidden="true" size={15} /> : <Sparkles className="flex-none text-(--lime-dark)" aria-hidden="true" size={15} />}
              <span className="@[40rem]:truncate">{pains?.status === "error" ? t("result.retryAnalysis") : t("result.analyze")}</span>
            </button>
          )}
          <button type="button" data-slot="save" className={`${ROW_BTN} size-11 flex-none text-(--ash-600) aria-pressed:border-(--lime-dark) aria-pressed:bg-(--lime) aria-pressed:text-(--ash-950) @[40rem]:col-start-3 @[40rem]:row-start-1 @[40rem]:size-8 disabled:cursor-wait`} onClick={() => void api.toggleLeadSaved(batchId, lead)} disabled={saving} aria-pressed={lead.saved} aria-label={t(lead.saved ? "result.unsaveLead" : "result.saveLead", { lead: lead.name })} title={t(lead.saved ? "result.unsaveLead" : "result.saveLead", { lead: lead.name })}>
            {saving ? <LoaderCircle className="ls-chat__spin" size={15} aria-hidden="true" /> : <Bookmark size={15} fill={lead.saved ? "currentColor" : "none"} aria-hidden="true" />}
          </button>
        </div>
      ) : null}
      {found.length ? (
        <div className="ls-chat__pains @[40rem]:col-span-full">
          <p className="ls-chat__pains-title"><Sparkles aria-hidden="true" size={13} />{t("result.pains")}</p>
          <ul className="ls-chat__pain-list">
            {found.map((pain, painIndex) => {
              const popId = `ls-chat-pain-${lead.id}-${painIndex}`;
              const open = openPainId === popId;
              return pain.sources.length || pain.detail ? (
                <li key={pain.tag} className="ls-chat__tag-tip-item">
                  <button
                    type="button"
                    className={`ls-chat__pain${open ? " is-open" : ""}`}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-controls={open ? popId : undefined}
                    onClick={(event) => api.togglePainPop(event.currentTarget, popId, pain, open)}
                  >{pain.tag}</button>
                </li>
              ) : <li key={pain.tag}><span className="ls-chat__pain">{pain.tag}</span></li>;
            })}
          </ul>
          {proposals.length ? (
            <button type="button" className="ls-chat__proposals-open" aria-haspopup="dialog" onClick={() => api.openProposal({ id: lead.id, name: lead.name, pains: found, proposals })}>
              {t("result.viewProposal")}
            </button>
          ) : null}
        </div>
      )
        : analyzed ? null
        : pains?.status === "error" ? <p className="ls-chat__result-note @[40rem]:col-span-full" role="alert">{t("result.analyzeError")}</p> : null}
    </li>
  );
});

/** What one message reads from the chat state: only the entries that belong to it, so unrelated updates leave it untouched. */
type MessageSlice = {
  cards: Record<string, CardState | "stale">;
  cardErrors: Record<string, string>;
  removedKeywords: Record<string, string[]>;
  cardEdits: Record<string, Record<string, string | boolean>>;
  batchReviews: Record<string, BatchReviewState>;
  scheduleAt: Record<string, string | null>;
  results: Record<string, ResultState>;
  analysisProgress: Record<string, { completed: number; total: number; active: string[] }>;
  draftBatchPickerOpen: Record<string, boolean>;
  batchLeads: Record<string, RowLead[]>;
  leadPains: Record<string, LeadPainState>;
  leadEnrich: Record<string, "busy" | "error">;
  saving: Record<string, true>;
  messageModelDeleteState: Record<string, "busy" | "done" | "cancelled" | "error">;
  messageModelDeleteErrors: Record<string, string>;
  modelChoice: Record<string, string>;
  newModelDraft: Record<string, { text: string }>;
  modelChoiceError: Record<string, boolean>;
  draftSendState: Record<string, string>;
  draftWhatsappRefs: Record<string, string>;
  draftEdits: Record<string, string>;
  draftEditsLive: Record<string, string>;
  draftEditEmpty: Record<string, boolean>;
  draftEditing: Record<string, boolean>;
  draftRegeneration: Record<string, { open?: boolean; guide?: string; busy?: boolean; error?: boolean }>;
  messageModelBusy: Record<string, boolean>;
  messageModelError: Record<string, "failed" | "limit">;
  draftBatchState: Record<number, string>;
  draftBatchQueued: Record<number, number>;
  draftBatchSync: Record<number, { status: "busy" | "done" | "error"; loaded?: number; replied?: number; automatic?: number; human?: number; unclear?: number; pending?: number }>;
  messageModels: Record<string, string>;
  messageQuota: MessageQuotaState | null;
  balance: number | null;
  /** Confirmation cards link to the plans page when credits run out (checked once in the chat, not per message). */
  canBilling: boolean;
  sending: boolean;
  serviceOffering: string;
  copied: string | null;
  tipId: string | null;
  painPopId: string | null;
};
const SLICE_MAPS = new Set<keyof MessageSlice>(["cards", "cardErrors", "removedKeywords", "cardEdits", "batchReviews", "scheduleAt", "results", "analysisProgress", "draftBatchPickerOpen", "batchLeads", "leadPains", "leadEnrich", "saving", "messageModelDeleteState", "messageModelDeleteErrors", "modelChoice", "newModelDraft", "modelChoiceError", "draftSendState", "draftWhatsappRefs", "draftEdits", "draftEditsLive", "draftEditEmpty", "draftEditing", "draftRegeneration", "messageModelBusy", "messageModelError", "draftBatchState", "draftBatchQueued", "draftBatchSync"]);
/** The chat state `buildSlice` picks from (raw, whole-conversation maps). */
type SliceSource = Omit<MessageSlice, "saving" | "tipId" | "painPopId"> & { savingLeadIds: ReadonlySet<string>; tip: { id: string } | null; painPop: { id: string } | null };

const EMPTY_MAP = Object.freeze({}) as Record<never, never>;
const pick = <K extends string | number, V>(source: Record<K, V>, keys: readonly K[]): Record<K, V> => {
  let out: Record<K, V> | null = null;
  for (const key of keys) {
    const value = source[key];
    if (value === undefined) continue;
    (out ??= {} as Record<K, V>)[key] = value;
  }
  return out ?? (EMPTY_MAP as Record<K, V>);
};
const EMPTY_SLICE: MessageSlice = {
  cards: EMPTY_MAP, cardErrors: EMPTY_MAP, removedKeywords: EMPTY_MAP, cardEdits: EMPTY_MAP, batchReviews: EMPTY_MAP, scheduleAt: EMPTY_MAP, results: EMPTY_MAP, analysisProgress: EMPTY_MAP, draftBatchPickerOpen: EMPTY_MAP, batchLeads: EMPTY_MAP, leadPains: EMPTY_MAP, leadEnrich: EMPTY_MAP, saving: EMPTY_MAP,
  messageModelDeleteState: EMPTY_MAP, messageModelDeleteErrors: EMPTY_MAP, modelChoice: EMPTY_MAP, newModelDraft: EMPTY_MAP, modelChoiceError: EMPTY_MAP,
  draftSendState: EMPTY_MAP, draftWhatsappRefs: EMPTY_MAP, draftEdits: EMPTY_MAP, draftEditsLive: EMPTY_MAP, draftEditEmpty: EMPTY_MAP, draftEditing: EMPTY_MAP, draftRegeneration: EMPTY_MAP, messageModelBusy: EMPTY_MAP, messageModelError: EMPTY_MAP, draftBatchState: EMPTY_MAP, draftBatchQueued: EMPTY_MAP, draftBatchSync: EMPTY_MAP,
  messageModels: EMPTY_MAP, messageQuota: null, balance: null, canBilling: false, sending: false, serviceOffering: "", copied: null, tipId: null, painPopId: null,
};
const QUOTA_KINDS: PendingKind[] = ["send_whatsapp_batch", "send_email", "send_email_batch"];

/** Picks the state entries one message reads (by card token, batch id, lead id and draft key). Shared state a message does not render stays out. */
function buildSlice(message: ChatMessage, s: SliceSource): MessageSlice {
  const actions = message.actions;
  if (!actions?.length) return EMPTY_SLICE;
  const tokens: string[] = [];
  const batchIds: string[] = [];
  const leadIds: string[] = [];
  const cardKeys: string[] = [];
  const draftKeys: string[] = [];
  let usesSending = false;
  let spend = false;
  let pending = false;
  let quota = false;
  let drafts = false;
  let batches = false;
  actions.forEach((action, index) => {
    if (action.type === "custom_mcp_proposal") {
      tokens.push(action.proposalId);
      usesSending = true;
    } else if (action.type === "message_model_delete_confirmation") {
      cardKeys.push(`${message.id}-${index}`);
    } else if (action.type === "pending_change") {
      tokens.push(action.token);
      pending = true;
      if (SPEND_KINDS.includes(action.change.kind)) spend = true;
      if (QUOTA_KINDS.includes(action.change.kind)) quota = true;
    } else if (action.type === "batch_result") {
      batches = true;
      batchIds.push(action.batchId);
      for (const row of s.batchLeads[action.batchId] ?? previewRows(action.preview)) if (row.id) leadIds.push(row.id);
      if (s.results[action.batchId]?.analyze === "done") usesSending = true;
    } else if (action.type === "message_model_choice") {
      cardKeys.push(`${message.id}-${index}`);
      usesSending = true;
    } else if (action.type === "message_suggestions") {
      drafts = true;
      usesSending = true;
      action.messages.forEach((_, draftIndex) => draftKeys.push(`${message.id}-${index}-${draftIndex}`));
    } else if (action.type === "lead_candidates") {
      usesSending = true;
    }
  });
  const saving: Record<string, true> = {};
  let anySaving = false;
  for (const id of leadIds) if (s.savingLeadIds.has(id)) { saving[id] = true; anySaving = true; }
  const tipId = s.tip && (s.tip.id.startsWith(`ls-chat-kw-${message.id}-`) || s.tip.id.startsWith(`ls-chat-action-${message.id}-`) || s.tip.id.startsWith(`ls-chat-result-${message.id}-`)) ? s.tip.id : null;
  const popId = s.painPop?.id;
  const painPopId = popId && leadIds.some((id) => popId.startsWith(`ls-chat-pain-${id}-`)) ? popId : null;
  const ids = [message.id];
  return {
    cards: pick(s.cards, tokens),
    cardErrors: pick(s.cardErrors, tokens),
    removedKeywords: pick(s.removedKeywords, tokens),
    cardEdits: pick(s.cardEdits, tokens),
    batchReviews: pick(s.batchReviews, tokens),
    scheduleAt: pick(s.scheduleAt, tokens),
    results: pick(s.results, batchIds),
    analysisProgress: pick(s.analysisProgress, batchIds),
    draftBatchPickerOpen: pick(s.draftBatchPickerOpen, batchIds),
    batchLeads: pick(s.batchLeads, batchIds),
    leadPains: pick(s.leadPains, leadIds),
    leadEnrich: pick(s.leadEnrich, leadIds),
    saving: anySaving ? saving : EMPTY_MAP,
    messageModelDeleteState: pick(s.messageModelDeleteState, cardKeys),
    messageModelDeleteErrors: pick(s.messageModelDeleteErrors, cardKeys),
    modelChoice: pick(s.modelChoice, cardKeys),
    newModelDraft: pick(s.newModelDraft, cardKeys),
    modelChoiceError: pick(s.modelChoiceError, cardKeys),
    draftSendState: pick(s.draftSendState, draftKeys),
    draftWhatsappRefs: pick(s.draftWhatsappRefs, draftKeys),
    draftEdits: pick(s.draftEdits, draftKeys),
    draftEditsLive: pick(s.draftEditsLive, draftKeys),
    draftEditEmpty: pick(s.draftEditEmpty, draftKeys),
    draftEditing: pick(s.draftEditing, draftKeys),
    draftRegeneration: pick(s.draftRegeneration, draftKeys),
    messageModelBusy: pick(s.messageModelBusy, draftKeys),
    messageModelError: pick(s.messageModelError, draftKeys),
    draftBatchState: drafts ? pick(s.draftBatchState, ids) : EMPTY_MAP,
    draftBatchQueued: drafts ? pick(s.draftBatchQueued, ids) : EMPTY_MAP,
    draftBatchSync: drafts ? pick(s.draftBatchSync, ids) : EMPTY_MAP,
    messageModels: drafts ? s.messageModels : EMPTY_MAP,
    messageQuota: quota ? s.messageQuota : null,
    balance: spend ? s.balance : null,
    canBilling: pending ? s.canBilling : false,
    sending: usesSending ? s.sending : false,
    serviceOffering: batches ? s.serviceOffering : "",
    copied: drafts ? s.copied : null,
    tipId,
    painPopId,
  };
}

const sameEntries = (a: object, b: object) => {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of keys) if (!Object.is(left[key], right[key])) return false;
  return true;
};
const sameSlice = (a: MessageSlice, b: MessageSlice) => {
  if (a === b) return true;
  for (const key of Object.keys(a) as (keyof MessageSlice)[]) {
    if (Object.is(a[key], b[key])) continue;
    if (SLICE_MAPS.has(key) && sameEntries(a[key] as object, b[key] as object)) continue;
    return false;
  }
  return true;
};

type ChatMessageItemProps = { message: ChatMessage; grouped: boolean; slice: MessageSlice; api: ChatApi };

/** One chat message with its cards. Re-renders only when its message, its slice of the state or the language changes. */
const ChatMessageItem = memo(function ChatMessageItem({ message, grouped, slice, api }: ChatMessageItemProps) {
  const t = useTranslations("leadSuiteChat");
  const locale = useLocale();
  const { cards, cardErrors, removedKeywords, cardEdits, batchReviews, scheduleAt, results, analysisProgress, draftBatchPickerOpen, batchLeads, leadPains, leadEnrich, saving } = slice;
  const { messageModelDeleteState, messageModelDeleteErrors, modelChoice, newModelDraft, modelChoiceError } = slice;
  const { draftSendState, draftWhatsappRefs, draftEdits, draftEditsLive, draftEditEmpty, draftEditing, draftRegeneration, messageModelBusy, messageModelError, draftBatchState, draftBatchQueued, draftBatchSync } = slice;
  const { messageModels, messageQuota, balance, canBilling, sending, serviceOffering, copied, tipId: openTipId, painPopId } = slice;
  return (
    <li key={message.id} className={`ls-chat__msg ls-chat__msg--${message.role}${grouped ? " is-grouped" : ""}`}>
      {message.role === "assistant" ? (
        <span className="ls-chat__avatar" aria-hidden="true">{grouped ? null : <BrandMark />}</span>
      ) : null}
      <div className="ls-chat__msg-body">
        <span className="ls-chat__sr">{message.role === "user" ? t("you") : t("assistant")}: </span>
        {message.progress?.length ? (
          <ul className="ls-chat__tool-progress" aria-label={t("toolProgress.label")}>
            {message.progress.map((item) => {
              const ToolIcon = item.name ? TOOL_HISTORY_ICON[item.name] ?? Wrench : Wrench;
              return <li key={item.id} role="status" aria-live="polite"><span className="ls-chat__tool-symbol" aria-hidden="true"><ToolIcon size={14} /></span><span className={`ls-chat__tool-progress-icon is-${item.status}`} aria-hidden="true">{item.status === "running" ? <LoaderCircle className="ls-chat__spin" size={13} /> : item.status === "done" ? <CircleCheck size={13} /> : <CircleAlert size={13} />}</span><span className="ls-chat__tool-progress-copy"><span>{progressCopyOf(t, item)}</span>{item.detail ? <small><span>{item.detail}</span></small> : null}</span></li>;
            })}
          </ul>
        ) : null}
        {message.content
          ? message.role === "assistant"
            ? <div className="ls-chat__md">{renderMarkdown(message.content.replace(/!\[/g, "["))}</div>
            : <p className="ls-chat__bubble">{renderUserMessage(message.content, message.leadMentions)}</p>
          : null}
        {message.notice ? <p className="ls-chat__action-note" role="status">{message.notice}</p> : null}
        {message.attachments?.length ? (
          <ul className="ls-chat__msg-files" aria-label={t("attachedFiles")}>
            {message.attachments.map((attachment) => {
              const Icon = KIND_ICON[attachment.kind];
              const label = <><Icon aria-hidden="true" size={14} /><span>{attachment.name}</span></>;
              return (
                <li key={attachment.name}>
                  {attachment.preview ? <button type="button" onClick={() => api.previewFile(attachment)} aria-label={t("previewFile", { name: attachment.name })} aria-haspopup="dialog">{label}</button> : label}
                </li>
              );
            })}
          </ul>
        ) : null}
        {message.actions?.map((action, index) => {
          if (action.type === "custom_mcp_proposal") {
            const state = cards[action.proposalId];
            const settled = state === "done" || state === "cancelled" || state === "stale" || state === "expired";
            const titleId = `ls-chat-custom-mcp-${message.id}-${index}`;
            // Already used: only the collapsed usage row; the raw answer stays behind the chevron.
            if (action.result !== undefined) {
              return <McpUsageCard key={action.proposalId} titleId={titleId} serverName={action.serverName} operation={humanizeOperation(action.operation, locale === "en" ? "en" : "es")} args={action.arguments} result={action.result} isError={action.resultError === true} />;
            }
            return (
              <article key={action.proposalId} className={`ls-chat__action${state ? ` is-${state}` : ""}`} aria-labelledby={titleId}>
                <header className="ls-chat__action-head">
                  <span className={`ls-chat__action-icon${state === "done" ? " is-done" : ""}`} aria-hidden="true">{state === "done" ? <CircleCheck size={18} /> : <Globe size={18} />}</span>
                  <h3 id={titleId}>{t("customMcp.title")}</h3>
                </header>
                <dl className="ls-chat__facts">
                  <div><dt>{t("customMcp.server")}</dt><dd><span>{action.serverName}</span></dd></div>
                  <div><dt>{t("customMcp.operation")}</dt><dd><span>{humanizeOperation(action.operation, locale === "en" ? "en" : "es")}</span></dd></div>
                </dl>
                <details className="ls-chat__more" open>
                  <summary>{t("customMcp.arguments")}</summary>
                  <McpArguments args={action.arguments} />
                </details>
                {!settled && state === "busy" ? <p className="ls-chat__action-progress" role="status"><span className="ls-chat__progress-bar" aria-hidden="true" />{t("customMcp.running")}</p> : null}
                {cardErrors[action.proposalId] ? <p className="ls-chat__action-error" role="alert"><CircleAlert aria-hidden="true" size={16} /><span>{cardErrors[action.proposalId]}</span></p> : null}
                {!settled ? (
                  <>
                    <p className="ls-chat__action-note">{t("customMcp.warning")}</p>
                    <div className="ls-chat__action-buttons">
                      <button type="button" className="ls-chat__action-secondary" disabled={state === "busy"} onClick={() => api.cancel(action.proposalId)}>{t("customMcp.cancel")}</button>
                      <button type="button" className="ls-chat__action-primary" disabled={state === "busy" || sending} onClick={() => void api.confirmCustomMcp(action, message.id)}>
                        {state === "busy" ? <LoaderCircle aria-hidden="true" size={15} className="ls-chat__spin" /> : state === "error" ? <RotateCcw aria-hidden="true" size={15} /> : <Check aria-hidden="true" size={15} />}
                        {state === "error" ? t("retry") : t("customMcp.confirm")}
                      </button>
                    </div>
                  </>
                ) : state === "cancelled" ? <p className="ls-chat__action-status" role="status">{t("customMcp.cancelled")}</p> : (state === "stale" || state === "expired") && !cardErrors[action.proposalId] ? <p className="ls-chat__action-status" role="status">{t("customMcp.unavailable")}</p> : null}
              </article>
            );
          }
          if (action.type === "message_model_delete_confirmation") {
            const cardKey = `${message.id}-${index}`;
            const state = messageModelDeleteState[cardKey];
            const titleId = `ls-chat-model-delete-${message.id}-${index}`;
            return (
              <article key={`${message.id}-${index}`} className={`ls-chat__action is-destructive${state ? ` is-${state}` : ""}`} aria-labelledby={titleId}>
                <header className="ls-chat__action-head">
                  <span className="ls-chat__action-icon" aria-hidden="true"><Trash2 size={18} /></span>
                  <h3 id={titleId}>{t("messageModelDelete.title", { name: action.name })}</h3>
                </header>
                {action.preview ? <blockquote className="ls-chat__quote">{action.preview}</blockquote> : null}
                {state === "done" ? <p className="ls-chat__action-status" role="status">{t("messageModelDelete.done")}</p>
                  : state === "cancelled" ? <p className="ls-chat__action-status" role="status">{t("messageModelDelete.cancelled")}</p>
                  : (
                    <>
                      {messageModelDeleteErrors[cardKey] ? <p className="ls-chat__action-error" role="alert"><CircleAlert aria-hidden="true" size={16} />{messageModelDeleteErrors[cardKey]}</p> : null}
                      <div className="ls-chat__action-buttons" role="group" aria-labelledby={titleId}>
                        <button type="button" disabled={state === "busy"} onClick={() => api.cancelMessageModelDelete(cardKey)}>{t("messageModelDelete.cancel")}</button>
                        <button type="button" className="ls-chat__action-primary" disabled={state === "busy"} onClick={() => void api.deleteMessageModel(action, cardKey)}>
                          {state === "busy" ? <LoaderCircle aria-hidden="true" size={15} className="ls-chat__spin" /> : <Trash2 aria-hidden="true" size={15} />}
                          {state === "busy" ? t("messageModelDelete.deleting") : t("messageModelDelete.confirm")}
                        </button>
                      </div>
                    </>
                  )}
              </article>
            );
          }
          if (action.type === "pending_change") {
            const { kind, leadName, data, before, extra = {}, review } = action.change;
            const state = cards[action.token];
            const spend = SPEND_KINDS.includes(kind);
            const destructive = kind === "delete_contact" || kind === "filter_batch" || kind === "unsave_saved_leads";
            const credits = Number(extra.credits ?? 0);
            const Icon = ACTION_ICON[kind];
            const titleId = `ls-chat-action-${message.id}-${index}`;
            const show = (key: keyof ChangeData, value: string | undefined) =>
              !value ? "—" : key === "channel" ? t(`channels.${value}`) : key === "status" ? t(`statuses.${value}`) : key === "contactedAt" ? formatTimeOf(locale, value) : value;
            const fields = (Object.keys(data) as (keyof ChangeData)[]).filter((key) => data[key] !== undefined && data[key] !== "");
            const shortFields = fields.filter((key) => key !== "message" && key !== "notes");
            const longFields = fields.filter((key) => key === "message" || key === "notes");
            const lines = (key: string) => (typeof extra[key] === "string" ? String(extra[key]).split("\n").filter(Boolean) : []);
            const tags = actionTagsOf(t, kind, extra);
            const quotaChannel: QuotaChannel | null = kind === "send_whatsapp_batch" ? "whatsapp" : kind === "send_email" || kind === "send_email_batch" ? "gmail" : null;
            const settled = state === "done" || state === "cancelled" || state === "stale" || state === "expired";
            const editable = EDITABLE_KINDS.includes(kind) && !settled && state !== "busy";
            const edit = editFor(cardEdits[action.token], extra);
            return (
              <article key={action.token} className={`ls-chat__action${destructive ? " is-destructive" : ""}${state ? ` is-${state}` : ""}`} aria-labelledby={titleId} {...(kind === "search_businesses" ? { "data-onboarding": "leadtita-search", "data-state": state ?? "pending" } : {})}>
                <header className="ls-chat__action-head">
                  <span className="ls-chat__action-icon" aria-hidden="true"><Icon size={18} /></span>
                  <h3 id={titleId}>{actionTitleOf(t, kind, leadName, extra)}</h3>
                </header>

                {quotaChannel && messageQuota ? (() => {
                  const usage = messageQuota[quotaChannel];
                  const label = t(`quota.${quotaChannel}`);
                  const remaining = Math.max(0, usage.limit - usage.used);
                  const monthly = quotaChannel === "whatsapp" || messageQuota.gmail.period === "month";
                  return <MessageQuotaMeter channel={quotaChannel} used={usage.used} limit={usage.limit} label={label} today={t.rich(monthly ? "quota.monthRemaining" : "quota.remaining", { count: remaining, n: (chunks) => <b>{chunks}</b> })} detail={t(quotaChannel === "whatsapp" ? "quota.monthSent" : monthly ? "quota.monthSentEmail" : "quota.sent", usage)} description={t(monthly ? "quota.monthProgress" : "quota.progress", { channel: label, ...usage })} />;
                })() : null}

                {spend ? (
                  <p className="ls-chat__cost">
                    <Coins aria-hidden="true" size={18} />
                    <span><strong>{credits > 0 ? t("creditsMax", { count: credits }) : t("free")}</strong>{credits > 0 ? <small>{t("chargedOnlyDelivered")}</small> : null}</span>
                  </p>
                ) : null}
                {spend && credits > 0 && balance !== null && balance < credits && !settled && state !== "busy" && state !== "no_credits" ? (
                  <p className="ls-chat__credit-warning" role="status">
                    <CircleAlert aria-hidden="true" size={16} />
                    <span>{balance === 0 ? t("creditWarning.none") : t("creditWarning.low", { available: balance, required: credits })} {canBilling ? <Link className="ls-chat__error-link" href="/planes">{t("buyCredits")}</Link> : null}</span>
                  </p>
                ) : null}

                {kind === "search_businesses" && keywordsOf(extra).length ? (() => {
                  const all = keywordsOf(extra);
                  const removed = removedKeywords[action.token] ?? [];
                  const kept = all.filter((keyword) => !removed.includes(keyword));
                  const editable = !settled && state !== "busy" && kept.length > 1;
                  return (
                    <ul className="ls-chat__keywords" aria-label={t("keywords.label")}>
                      {kept.map((keyword, keywordIndex) => {
                        const tipId = `ls-chat-kw-${message.id}-${index}-${keywordIndex}`;
                        return (
                          <li key={keyword}>
                            <span className="ls-chat__keyword" tabIndex={0} {...tipHandlers(api, openTipId, tipId, t("keywords.hint", { keyword }))}><Search aria-hidden="true" size={13} />{keyword}</span>
                            {editable ? (
                              <button type="button" className="ls-chat__keyword-remove" onClick={() => api.removeKeyword(action.token, keyword)} aria-label={t("keywords.remove", { keyword })}>
                                <X aria-hidden="true" size={13} />
                              </button>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  );
                })() : null}
                {tags.length ? <ChipList chips={tags} scope={`ls-chat-action-${message.id}-${index}`} openTipId={openTipId} api={api} /> : null}

                {shortFields.length ? (
                  <dl className="ls-chat__facts">
                    {shortFields.map((key) => (
                      <div key={key}>
                        <dt>{t(`fields.${key}`)}</dt>
                        <dd>
                          {before && before[key] !== undefined && before[key] !== data[key] ? <s>{show(key, before[key])}</s> : null}
                          <span>{show(key, data[key])}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {longFields.map((key) => (
                  <blockquote key={key} className="ls-chat__quote" aria-label={t(`fields.${key}`)}>{data[key]}</blockquote>
                ))}

                {(["doubtful", "preview"] as const).map((key) => lines(key).length && !(key === "preview" && review) ? (
                  <details key={key} className={`ls-chat__more${key === "doubtful" ? " is-doubtful" : ""}`} open={key === "doubtful"}>
                    <summary>{t(`fields.${key}`)}</summary>
                    <ul>{lines(key).map((line) => <li key={line}>{line}</li>)}</ul>
                  </details>
                ) : null)}

                {kind === "send_email" ? (
                  <div className="ls-chat__draft-edit">
                    <label><span>{t("emailCard.to")}</span><input type="email" value={String(edit.to)} onChange={(event) => api.editCard(action.token, "to", event.target.value)} disabled={!editable} maxLength={254} /></label>
                    <label><span>{t("emailCard.subject")}</span><input type="text" value={String(edit.subject)} onChange={(event) => api.editCard(action.token, "subject", event.target.value)} disabled={!editable} maxLength={200} /></label>
                    <label><span>{t("emailCard.body")}</span><textarea value={String(edit.body)} onChange={(event) => api.editCard(action.token, "body", event.target.value)} disabled={!editable} maxLength={5000} rows={7} /></label>
                  </div>
                ) : kind === "create_meeting" ? (
                  <div className="ls-chat__draft-edit">
                    <label><span>{t("meetingCard.title")}</span><input type="text" value={String(edit.title)} onChange={(event) => api.editCard(action.token, "title", event.target.value)} disabled={!editable} maxLength={200} /></label>
                    <div className="ls-chat__draft-row">
                      <label><span>{t("meetingCard.start")}</span><input type="datetime-local" value={String(edit.start)} onChange={(event) => api.editCard(action.token, "start", event.target.value)} disabled={!editable} /></label>
                      <label><span>{t("meetingCard.duration")}</span>
                        <select value={String(edit.durationMinutes)} onChange={(event) => api.editCard(action.token, "durationMinutes", event.target.value)} disabled={!editable}>
                          {[15, 30, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{t("meetingCard.minutes", { minutes })}</option>)}
                        </select>
                      </label>
                    </div>
                    {extra.attendee ? <label className="ls-chat__check"><input type="checkbox" checked={Boolean(edit.invite)} onChange={(event) => api.editCard(action.token, "invite", event.target.checked)} disabled={!editable} /><span>{t("meetingCard.invite", { email: String(extra.attendee) })}</span></label> : null}
                  </div>
                ) : null}
                {review ? <BatchReview channel={kind === "send_email_batch" ? "email" : "whatsapp"} original={review} state={reviewFor(batchReviews, action.token, review)} disabled={settled || state === "busy"} onChange={(next) => api.changeReview(action.token, next)} /> : null}
                {kind === "send_email_batch" ? <p className="ls-chat__action-note">{t("emailCard.batchNote", { seconds: 20 })}</p>
                  : kind === "send_whatsapp_batch" ? <p className="ls-chat__action-note">{t("whatsappCard.batchNote", { min: 45, max: 120 })}</p> : null}
                {BATCH_SEND_KINDS.includes(kind) && extra.skippedNames ? <p className="ls-chat__action-note">{t(kind === "send_email_batch" ? "emailCard.skipped" : "whatsappCard.skipped", { names: String(extra.skippedNames).split("\n").join(", ") })}</p> : null}
                {SCHEDULABLE_KINDS.includes(kind) && !settled ? <SchedulePicker value={scheduleFor(scheduleAt, action.token, extra)} disabled={state === "busy"} onChange={(next) => api.changeSchedule(action.token, next)} /> : null}

                {destructive && !settled ? <p className="ls-chat__action-note">{t("irreversible")}</p> : null}

                <footer className="ls-chat__action-foot" aria-live="polite">
                  {state === "done" ? (
                    <p className="ls-chat__action-status is-done"><CircleCheck aria-hidden="true" size={16} />{t("statusConfirmed")}</p>
                  ) : state === "cancelled" ? (
                    <p className="ls-chat__action-status"><Ban aria-hidden="true" size={16} />{t("statusCancelled")}</p>
                  ) : state === "expired" ? (
                    <p className="ls-chat__action-status"><Ban aria-hidden="true" size={16} />{t("statusExpired")}</p>
                  ) : state === "needs_gmail" ? (
                    <div className="ls-chat__action-connect" role="status">
                      <p>{t("googleNeeds.gmail")}</p>
                      <GoogleFeatureConnectButton feature="gmail" returnTo="/leadtita" />
                    </div>
                  ) : state === "needs_whatsapp" ? (
                    <div className="ls-chat__drive-connect">
                      <p className="ls-chat__action-note">{t("whatsappNeeds")}</p>
                      <WhatsAppConnectCard compact />
                    </div>
                  ) : state === "stale" ? (
                    <p className="ls-chat__action-status" role="status">{t("staleChange")}</p>
                  ) : state === "busy" ? (
                    <div className="ls-chat__action-progress" role="status">
                      <span className="ls-chat__progress-bar" aria-hidden="true" />
                      <span>{spend ? t("running") : t("confirming")}</span>
                    </div>
                  ) : (
                    <>
                      {state === "error" || state === "no_credits" ? (
                        <p className="ls-chat__action-error" role="alert">
                          <CircleAlert aria-hidden="true" size={16} />
                          <span>{cardErrors[action.token] ?? t("confirmErrors.generic")}{state === "no_credits" && canBilling ? <> <Link className="ls-chat__error-link" href="/planes">{t("buyCredits")}</Link></> : null}</span>
                        </p>
                      ) : null}
                      <div className="ls-chat__action-buttons">
                        <button type="button" className="ls-chat__action-secondary" onClick={() => api.cancel(action.token)}>{t("cancelAction")}</button>
                        {(() => {
                          const when = SCHEDULABLE_KINDS.includes(kind) ? scheduleFor(scheduleAt, action.token, extra) : null;
                          const count = review ? batchReviewCount(reviewFor(batchReviews, action.token, review)) : 1;
                          const blocked = (Boolean(review) && !batchReviewReady(reviewFor(batchReviews, action.token, review!), kind === "send_email_batch" ? "email" : "whatsapp")) || (when !== null && !sendAtValid(when));
                          return (
                            <button type="button" className="ls-chat__action-primary" disabled={blocked} onClick={() => void api.confirm(action.token, kind, leadName, tags)}>
                              {state === "error" || state === "no_credits" ? <RotateCcw aria-hidden="true" size={16} /> : destructive ? <Trash2 aria-hidden="true" size={16} /> : when ? <CalendarClock aria-hidden="true" size={16} /> : review ? <Send aria-hidden="true" size={16} /> : <Check aria-hidden="true" size={16} />}
                              {state === "error" || state === "no_credits" ? t("retry") : destructive ? t("deleteAction") : when ? t("schedule.confirm", { count }) : review ? t("batchReview.send", { count }) : t("confirmAction")}
                            </button>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </footer>
              </article>
            );
          }
          if (action.type === "batch_result") {
            const state = results[action.batchId] ?? {};
            const titleId = `ls-chat-result-${message.id}-${index}`;
            const rows = batchLeads[action.batchId] ?? previewRows(action.preview);
            // Mismo orden de prioridad que la cadena de mensajes de abajo: pinta en rojo solo el estado que se muestra.
            const resultIsError = state.downloadError ? true
              : state.analyze === "busy" ? false
              : state.save === "error" ? true
              : state.saved ? false
              : state.analyze === "done" && state.analyzed ? false
              : state.analyze === "error" ? true
              : state.enrich === "done" ? false
              : state.enrich === "error" ? true
              : state.wa === "error" || state.waReplace === "error" ? true
              : state.waReplace === "done" && state.waReplaced ? state.waReplaced.replaced === 0
              : false;
            return (
              <article key={index} className="ls-chat__result" aria-labelledby={titleId}>
                <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                  <span className="ls-chat__action-icon is-done row-span-2 self-start" aria-hidden="true"><CircleCheck size={18} /></span>
                  <h3 id={titleId} className="m-0 min-w-0 self-end text-base leading-[1.3] font-bold tracking-[-0.02em] text-balance text-(color:--ink)">{t(`result.title.${action.kind}`, { count: action.count })}</h3>
                  {action.charged > 0 ? <p className="m-0 flex min-w-0 items-center gap-1.5 self-start text-[13px] leading-[1.3] font-semibold tabular-nums text-(color:--ash-700)"><Coins className="shrink-0" aria-hidden="true" size={14} />{t("result.charged", { count: action.charged })}</p> : <span />}
                  <div className="col-span-2 mt-2.5 grid grid-cols-2 gap-2 sm:col-span-1 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:flex sm:items-start sm:gap-2">
                    {(["xlsx", "csv"] as const).map((format) => (
                      <button key={format} type="button" className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-(--line) bg-(--paper) px-2 text-[12.5px] whitespace-nowrap font-semibold text-(color:--ink) transition-colors hover:not-disabled:border-(--ash-400) hover:not-disabled:bg-(--ash-50) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ash-950) disabled:cursor-wait disabled:opacity-55 sm:min-h-9 sm:gap-2 sm:px-3 sm:text-xs" onClick={() => void api.download(action.batchId, format)} disabled={Boolean(state.download)}>
                        {state.download === format ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={14} /> : <Download aria-hidden="true" size={14} />}{t(`result.${format}`)}
                      </button>
                    ))}
                  </div>
                </header>
                {action.tags.length || serviceOffering ? (
                  <div className="flex flex-col gap-2.5">
                    {action.tags.length ? <ChipList chips={action.tags} scope={`ls-chat-result-${message.id}-${index}`} openTipId={openTipId} api={api} /> : null}
                    {serviceOffering ? <p className="m-0 text-[12.5px] leading-snug text-(color:--muted) [overflow-wrap:anywhere] sm:truncate">{t("filters.focus", { focus: serviceOffering })}</p> : null}
                  </div>
                ) : null}
                {rows.length ? (
                  <ul className="ls-chat__result-rows is-scroll @container" aria-label={t("result.preview")} tabIndex={0}>
                    {rows.map((lead, i) => <LeadRow key={lead.id || `${lead.name}-${i}`} lead={lead} batchId={action.batchId} pains={lead.id ? leadPains[lead.id] : undefined} enrichState={lead.id ? leadEnrich[lead.id] : undefined} saving={Boolean(lead.id && saving[lead.id])} openPainId={painIdFor(painPopId, lead.id)} api={api} />)}
                  </ul>
                ) : null}
                <div className="ls-chat__result-actions">
                  <button type="button" className="ls-chat__result-primary" onClick={() => api.openBatch(action.batchId, action.kind, action.count)}>{t("result.viewMore")}<Maximize2 aria-hidden="true" size={15} /></button>
                  <ResultActionsMenu label={t("result.actions")} items={[
                    ...(rows.some((lead) => !lead.saved) ? [{ key: "save", label: t("result.saveAll", { count: action.count }), icon: <Bookmark aria-hidden="true" size={15} />, busy: state.save === "busy", disabled: state.save === "busy" || state.analyze === "busy", onSelect: () => void api.saveBatchLeads(action.batchId, undefined, rows) }] : []),
                    ...(rows.some((lead) => lead.saved) ? [{ key: "unsave", label: t("result.unsaveAll"), icon: <Bookmark aria-hidden="true" size={15} />, busy: state.save === "busy", disabled: state.save === "busy" || state.analyze === "busy", onSelect: () => void api.unsaveBatchLeads(action.batchId, rows) }] : []),
                    { key: "analyze", label: state.analyze === "busy" ? t("result.analyzing") : t("result.analyzeBatch"), icon: <Sparkles aria-hidden="true" size={15} />, busy: state.analyze === "busy", disabled: state.analyze === "busy" || state.analyze === "done", onSelect: () => api.askAnalyze(action.batchId) },
                    { key: "enrich", label: state.enrich === "busy" ? t("result.enriching") : t("result.enrichBatch"), icon: <AtSign aria-hidden="true" size={15} />, busy: state.enrich === "busy", disabled: state.enrich === "busy" || state.enrich === "done", onSelect: () => void api.enrich(action.batchId) },
                    { key: "wa", label: state.wa === "busy" ? t("result.waChecking") : t("result.waCheck"), icon: <FaWhatsapp aria-hidden="true" size={15} />, busy: state.wa === "busy", disabled: state.wa === "busy" || state.waReplace === "busy" || state.waError === "notConnected" || (rows.length > 0 && rows.every((lead) => lead.whatsappStatus !== "")), onSelect: () => void api.checkWhatsApp(action.batchId) },
                  ]} />
                  {state.analyze === "done" && (state.analyzed?.findings ?? 0) > 0 ? (
                    <div className="ls-chat__draft-batch-actions">
                      <button type="button" onClick={() => api.toggleDraftBatchPicker(action.batchId)} disabled={sending || rows.length === 0}>
                        <Sparkles aria-hidden="true" size={15} />{t("result.draftBatch")}
                      </button>
                      {draftBatchPickerOpen[action.batchId] ? (
                        <div className="ls-chat__draft-batch-picker" role="group" aria-label={t("result.draftBatchChoose")}>
                          <span>{t("result.draftBatchChoose")}</span>
                          <button type="button" onClick={() => api.draftBatchMessages(action.batchId, action.tags, rows, "whatsapp")} disabled={sending}><SiWhatsapp aria-hidden="true" size={15} />WhatsApp</button>
                          <button type="button" onClick={() => api.draftBatchMessages(action.batchId, action.tags, rows, "email")} disabled={sending}><SiGmail aria-hidden="true" size={15} />Gmail</button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {rows.some((lead) => lead.whatsappStatus === "none") ? (
                    <button type="button" onClick={() => void api.replaceNoWhatsApp(action.batchId)} disabled={state.wa === "busy" || state.waReplace === "busy" || state.waError === "notConnected"}>
                      {state.waReplace === "busy" ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> : <PackagePlus aria-hidden="true" size={15} />}
                      {state.waReplace === "busy" ? t("result.waReplacing") : t("result.waReplace", { count: rows.filter((lead) => lead.whatsappStatus === "none").length })}
                    </button>
                  ) : null}
                </div>
                <p className={`ls-chat__result-status${resultIsError ? " ls-chat__result-status--error" : ""}`} role="status">
                  {state.downloadError ? t("result.downloadError")
                    : state.analyze === "busy" ? (() => {
                      const progress = analysisProgress[action.batchId];
                      return progress ? t("result.analysisProgress", { completed: progress.completed, total: progress.total || rows.length, leads: progress.active.join(", ") || t("result.preparing") }) : "";
                    })()
                    : state.save === "error" ? t("result.saveError")
                    : state.saved ? t("result.savedCount", { count: state.saved })
                    : state.analyze === "done" && state.analyzed ? (state.analyzed.skipped > 0 || state.analyzed.limited > 0 || state.analyzed.failed > 0
                      ? t("result.analyzedPartial", { processed: state.analyzed.analyzed, total: state.analyzed.total, findings: state.analyzed.findings, skipped: state.analyzed.skipped, limited: state.analyzed.limited, failed: state.analyzed.failed })
                      : t("result.analyzed", { analyzed: state.analyzed.analyzed, total: state.analyzed.total, findings: state.analyzed.findings }))
                    : state.analyze === "error" ? t("result.analyzeError")
                    : state.enrich === "done" ? t("result.enrichDone", { count: state.enriched ?? 0 })
                    : state.enrich === "error" ? state.enrichError || t("result.enrichError")
                    : state.wa === "error" || state.waReplace === "error" ? (state.waError === "notConnected"
                      ? <>{t("result.waNotConnected")} <Link className="ls-chat__error-link" href="/integraciones">{t("result.waConnect")}</Link></>
                      : t(state.waError === "unavailable" ? "result.waUnavailable" : "result.waError"))
                    : state.waReplace === "done" && state.waReplaced ? t("result.waReplaced", { count: state.waReplaced.replaced, remaining: state.waReplaced.remaining })
                    : state.wa === "done" && state.waCounts ? t("result.waDone", { verified: state.waCounts.verified, none: state.waCounts.none, unknown: state.waCounts.unknown })
                    : ""}
                </p>
              </article>
            );
          }
          if (action.type === "message_model_choice") {
            const choiceKey = `${message.id}-${index}`;
            const selected = modelChoice[choiceKey] ?? action.models.find((model) => !model.id.startsWith("preset-"))?.id ?? "none"; // los predefinidos se ofrecen, pero no se preseleccionan
            const draft = newModelDraft[choiceKey] ?? { text: "" };
            const generate = async () => {
              let modelId: string | null = null;
              if (selected === "new") {
                if (!draft.text.trim()) return;
                const response = await fetch("/api/lead-suite/chat/message-models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: draft.text.trim() }) });
                if (!response.ok) { api.setModelChoiceError(choiceKey, true); return; }
                const result = await response.json() as { item?: { id?: string } };
                if (!result.item?.id) { api.setModelChoiceError(choiceKey, true); return; }
                modelId = result.item.id;
                api.addModelToCache({ id: modelId, text: draft.text.trim() });
              } else if (selected !== "none") modelId = selected;
              api.setModelChoiceError(choiceKey, false);
              api.send(t("modelChoice.continue"), { messageModelId: modelId, messageModelChoiceMade: true });
            };
            return <section key={choiceKey} className="ls-chat__model-choice" aria-labelledby={`${choiceKey}-title`}>
              <h3 id={`${choiceKey}-title`}>{t("modelChoice.question")}</h3>
              <label><span>{t("modelChoice.select")}</span><select value={selected} onChange={(event) => api.chooseModel(choiceKey, event.target.value)}>
                {action.models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
                <option value="none">{t("modelChoice.none")}</option><option value="new">{t("modelChoice.create")}</option>
              </select></label>
              {selected === "new" ? <div className="ls-chat__model-choice-fields">
                <label><span>{t("modelChoice.text")}</span><textarea maxLength={4096} rows={4} value={draft.text} onChange={(event) => api.setNewModelText(choiceKey, event.target.value)} /></label>
              </div> : null}
              <button type="button" className="ls-chat__draft-send" disabled={sending || (selected === "new" && !draft.text.trim())} onClick={() => void generate()}>{t("modelChoice.generate")}</button>
              {modelChoiceError[choiceKey] ? <span className="ls-chat__draft-send-error" role="alert">{t("modelChoice.saveError")}</span> : null}
            </section>;
          }
          if (action.type === "message_suggestions") {
            return (
              <div key={index} className="ls-chat__drafts" role="group" aria-label={t("draftsFor", { lead: action.leadName })}>
                {action.messages.map((draftMessage, draftIndex) => {
                  const key = `${message.id}-${index}-${draftIndex}`;
                  const draftText = draftEditsLive[key] ?? draftEdits[key] ?? draftMessage.text;
                  const ChannelIcon = draftMessage.channel === "email" ? SiGmail : SiWhatsapp;
                  const canSend = action.sendChannels?.[draftMessage.channel] === true;
                  const hasRecipient = action.hasRecipient?.[draftMessage.channel] === true;
                  const sendState = draftSendState[key];
                  const sendFailed = ["send_failed", "not_queued", "invalid_phone", "not_on_whatsapp", "lookup_failed"].includes(sendState);
                  const batchSending = draftBatchState[message.id] === "busy";
                  const regeneration = draftRegeneration[key] ?? {};
                  const sentOrQueued = sendState === "queued" || sendState === "sent" || sendState === "waiting_reconnect";
                  return (
                    <div key={key} className="ls-chat__draft-row">
                      <article className="ls-chat__draft">
                        <header>
                          <span className="ls-chat__draft-channel"><ChannelIcon className={`is-${draftMessage.channel}`} aria-hidden="true" size={15} />{t(`channels.${draftMessage.channel}`)}{action.messages.length > 1 ? <em>{t("option", { n: draftIndex + 1 })}</em> : null}</span>
                          <div className="ls-chat__draft-header-actions">
                            <button type="button" className={copied === key ? "is-copied" : undefined} onClick={() => api.copyDraft(key, draftText, draftMessage.subject)} aria-label={t("copyDraft", { n: draftIndex + 1 })}>
                              {copied === key ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}
                              {copied === key ? t("copied") : t("copy")}
                            </button>
                            <button type="button" className="ls-chat__draft-edit-toggle" disabled={batchSending || sendState === "busy" || sendState === "queued"} onClick={() => api.toggleDraftEditing(key)} aria-expanded={Boolean(draftEditing[key])}>
                              {draftEditing[key] ? t("draftSend.doneEditing") : t("draftSend.edit")}
                            </button>
                            <button type="button" className="ls-chat__draft-edit-toggle" disabled={sending || batchSending || Boolean(sendState && sentOrQueued)} onClick={() => api.toggleRegeneration(key)} aria-expanded={Boolean(regeneration.open)}>
                              <RotateCcw aria-hidden="true" size={14} />{t("draftSend.regenerate")}
                            </button>
                          </div>
                        </header>
                        {regeneration.open ? (
                          <div className="ls-chat__draft-regenerate">
                            <label className="ls-chat__draft-editor">
                              <span>{t("draftSend.regenerateGuideLabel")}</span>
                              <textarea maxLength={300} rows={2} value={regeneration.guide ?? ""} placeholder={t("draftSend.regenerateGuidePlaceholder")} disabled={regeneration.busy} onChange={(event) => api.setRegenerationGuide(key, event.target.value)} />
                            </label>
                            <div className="ls-chat__draft-regenerate-actions">
                              <button type="button" className="ls-chat__draft-send" disabled={sending || regeneration.busy} onClick={() => api.regenerateDraft(action, message, index, draftIndex, draftMessage.channel, key)}>
                                {regeneration.busy ? <LoaderCircle aria-hidden="true" size={14} className="ls-chat__spin" /> : <RotateCcw aria-hidden="true" size={14} />}
                                {regeneration.busy ? t("draftSend.regenerating") : t("draftSend.regenerateNow")}
                              </button>
                              <button type="button" className="ls-chat__draft-edit-toggle" disabled={regeneration.busy} onClick={() => api.closeRegeneration(key)}>{t("draftSend.cancelRegenerate")}</button>
                            </div>
                            {regeneration.error ? <span className="ls-chat__draft-send-error" role="alert">{t("draftSend.regenerateError")}</span> : null}
                          </div>
                        ) : null}
                        {draftMessage.subject ? <p className="ls-chat__draft-subject">{draftMessage.subject}</p> : null}
                        {draftEditing[key] ? (
                          <label className="ls-chat__draft-editor">
                            <span>{t("draftSend.editLabel")}</span>
                            <DraftMessageInput value={draftText} onEdit={(value) => api.updateDraftEdit(key, value)} onCommit={(value) => api.commitDraftEdit(key, value)} />
                          </label>
                        ) : <p className="ls-chat__draft-text">{draftText}</p>}
                        {canSend ? (
                          <div className="ls-chat__draft-send-row">
                            <button type="button" className={`ls-chat__draft-send is-${draftMessage.channel}`} disabled={batchSending || !hasRecipient || sendState === "busy" || sendState === "queued" || sendState === "sent" || sendState === "waiting_reconnect" || (draftEditEmpty[key] ?? !draftText.trim())} onClick={() => void api.prepareDraftSend(action, draftMessage, key)}>
                              {sendState === "busy" ? <LoaderCircle aria-hidden="true" size={15} className="ls-chat__spin" /> : sendState === "queued" || sendState === "sent" ? <Check aria-hidden="true" size={15} /> : <Send aria-hidden="true" size={15} />}
                              {sendState === "queued" ? t("draftSend.queuedButton") : sendState === "sent" ? t("draftSend.sentButton") : sendState === "waiting_reconnect" ? t("draftSend.waitingButton") : sendFailed ? t("draftSend.retryButton") : t(action.previouslyContacted ? `draftSend.followup${draftMessage.channel === "email" ? "Email" : "Whatsapp"}` : `draftSend.${draftMessage.channel}`)}
                            </button>
                            <button type="button" className={`ls-chat__draft-model-star${messageModels[draftText.trim()] ? " is-saved" : ""}`} disabled={messageModelBusy[key]} onClick={() => void api.toggleMessageModel(key, draftText.trim())} aria-label={t(messageModels[draftText.trim()] ? "draftSend.removeModel" : "draftSend.saveModel")} aria-pressed={Boolean(messageModels[draftText.trim()])} title={t(messageModels[draftText.trim()] ? "draftSend.removeModel" : "draftSend.saveModel")}>
                                {messageModelBusy[key] ? <LoaderCircle aria-hidden="true" size={17} className="ls-chat__spin" /> : <Star aria-hidden="true" size={17} fill={messageModels[draftText.trim()] ? "currentColor" : "none"} />}
                            </button>
                            {messageModelError[key] ? <span className="ls-chat__draft-send-error" role="alert">{t(messageModelError[key] === "limit" ? "draftSend.modelLimitReached" : "draftSend.modelSaveError")}</span> : null}
                            {!hasRecipient ? <span className="ls-chat__draft-send-hint">{t(`draftSend.missing${draftMessage.channel === "email" ? "Email" : "Whatsapp"}`)}</span> : null}
                            {sendState === "waiting_reconnect" ? (
                              <span className="ls-chat__draft-send-error" role="status">{t("draftSend.waitingReconnect")} <Link className="ls-chat__error-link" href="/integraciones">{t("draftSend.connect")}</Link></span>
                            ) : sendFailed ? (
                              <span className="ls-chat__draft-send-error" role="alert">{t(`draftSend.errors.${sendState === "send_failed" ? "sendFailed" : sendState}`)}</span>
                            ) : null}
                            {sendState && sendState !== "busy" && sendState !== "queued" ? (
                              sendState === "sent" || sendState === "waiting_reconnect" || sendFailed ? null : <span className="ls-chat__draft-send-error" role="alert">
                                {t(`draftSend.errors.${sendState === "whatsapp_unavailable" ? "whatsappUnavailable" : sendState === "whatsapp_monthly_limit" ? "whatsappMonthlyLimit" : sendState === "rate" ? "rate" : sendState}`)}
                                {sendState === "needs_gmail" || sendState === "needs_whatsapp" ? <> <Link className="ls-chat__error-link" href="/integraciones">{t("draftSend.connect")}</Link></> : null}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </article>
                      {action.painSources?.length ? (
                        <details className="ls-chat__draft-sources">
                          <summary>{t("draftSend.painSources")}</summary>
                          <div className="ls-chat__draft-sources-content">
                            {action.painSources.map((pain, painIndex) => (
                              <section key={`${pain.tag}-${painIndex}`}>
                                <strong>{pain.tag}</strong>
                                <PainSources pain={pain} />
                              </section>
                            ))}
                          </div>
                        </details>
                      ) : null}
                    </div>
                  );
                })}
                <span className="ls-chat__sr" role="status" aria-live="polite">{copied ? t("copied") : ""}</span>
              </div>
            );
          }
          if (action.type === "google_feature_connect") {
            // The email card already offers the connect button when confirming; don't repeat it.
            if (message.actions?.some((item) => item.type === "pending_change" && ["send_email", "send_email_batch"].includes(item.change.kind))) return null;
            return (
              <div key={index} className="ls-chat__action-connect">
                <p>{t(`googleNeeds.${action.feature}`)}</p>
                <GoogleFeatureConnectButton feature={action.feature} returnTo="/leadtita" />
              </div>
            );
          }
          if (action.type === "whatsapp_connect") {
            // One per message, and none when a WhatsApp batch card in the same message already offers it on confirm.
            if (message.actions?.some((item) => item.type === "pending_change" && item.change.kind === "send_whatsapp_batch")) return null;
            if (message.actions?.findIndex((item) => item.type === "whatsapp_connect") !== index) return null;
            return <div key={index} className="ls-chat__drive-connect"><WhatsAppConnectCard compact /></div>;
          }
          if (action.type === "google_connect") {
            return <div key={index} className="ls-chat__drive-connect"><GoogleDriveConnect compact returnTo="/leadtita" /></div>;
          }
          if (action.type === "drive_file") {
            return (
              <p key={index} className="ls-chat__drive-read">
                <SiGoogledrive aria-hidden="true" className="ls-chat__drive-icon" />
                <span>{t("drive.read", { name: action.name })}</span>
                {action.kind === "csv" ? <small>{t("csvRows", { count: action.rows })}</small> : null}
              </p>
            );
          }
          if (action.type === "lead_candidates" && action.candidates.length) {
            return (
              <div key={index} className="ls-chat__options" role="group" aria-label={t("chooseLead")}>
                {action.candidates.slice(0, 3).map((lead, i) => (
                  <button key={`${lead.name}-${i}`} type="button" disabled={sending} onClick={() => api.send(t("pickReply", { name: lead.name }))}>
                    <span><strong>{lead.name}</strong>{[lead.category, lead.city].filter(Boolean).length ? <small>{[lead.category, lead.city].filter(Boolean).join(" · ")}</small> : null}</span>
                    <ChevronRight aria-hidden="true" size={16} />
                  </button>
                ))}
              </div>
            );
          }
          return null;
        })}
        {message.actions?.length ? (() => {
          const allWhatsAppDrafts = message.actions.flatMap((action, actionIndex) => action.type === "message_suggestions"
            ? action.messages.flatMap((draftMessage, draftIndex) => draftMessage.channel === "whatsapp" && action.sendChannels?.whatsapp && action.hasRecipient?.whatsapp && action.leadId
              ? [{ action, leadId: action.leadId, draftMessage, key: `${message.id}-${actionIndex}-${draftIndex}` }] : []) : []);
          const whatsappDrafts = allWhatsAppDrafts.filter(({ key }) => !["queued", "sent", "waiting_reconnect"].includes(draftSendState[key]));
          const sendState = draftBatchState[message.id];
          const syncState = draftBatchSync[message.id];
          const allSent = allWhatsAppDrafts.length > 0 && allWhatsAppDrafts.every(({ key }) => draftSendState[key] === "sent");
          const syncItems = allWhatsAppDrafts.map(({ key, leadId, draftMessage }) => ({ leadId, ref: draftWhatsappRefs[key] ?? "", message: draftEditsLive[key] ?? draftEdits[key] ?? draftMessage.text }));
          if (allWhatsAppDrafts.length < 2 && !allSent) return null;
          return (
            <div className="ls-chat__draft-batch-send">
              {allWhatsAppDrafts.length > 1 ? <>
                <button type="button" className="ls-chat__draft-send is-whatsapp" disabled={!whatsappDrafts.length || sendState === "busy"} onClick={() => void api.prepareBatchDraftSend(whatsappDrafts, message.id)}>
                  {sendState === "busy" ? <LoaderCircle aria-hidden="true" size={15} className="ls-chat__spin" /> : sendState === "queued" ? <Check aria-hidden="true" size={15} /> : <SiWhatsapp aria-hidden="true" size={15} />}
                  {sendState === "queued" && !whatsappDrafts.length ? t("draftSend.batchQueuedButton") : sendState === "busy" ? t("draftSend.sendingAll") : t("draftSend.sendAll")}
                </button>
                <span>{t("draftSend.sendAllCount", { count: whatsappDrafts.length || draftBatchQueued[message.id] || allWhatsAppDrafts.length })}</span>
              </> : null}
              {allSent ? <button type="button" className="ls-chat__draft-send is-whatsapp" disabled={syncState?.status === "busy" || syncState?.status === "done" || syncItems.some((item) => !item.ref)} onClick={() => void api.syncWhatsAppBatch(syncItems, message.id)}>
                {syncState?.status === "busy" ? <LoaderCircle aria-hidden="true" size={15} className="ls-chat__spin" /> : syncState?.status === "done" ? <Check aria-hidden="true" size={15} /> : <ContactRound aria-hidden="true" size={15} />}
                {syncState?.status === "done" ? t("draftSend.contactsLoaded", { count: syncState.loaded ?? 0 }) : t("draftSend.loadContacted")}
              </button> : null}
              {sendState === "partial" ? <span role="alert">{t("draftSend.batchPartial", { count: draftBatchQueued[message.id] ?? 0 })}</span> : null}
              {syncState?.status === "done" ? <span role="status">{t("draftSend.contactsLoadedSummary", { replied: syncState.replied ?? 0, automatic: syncState.automatic ?? 0, human: syncState.human ?? 0, unclear: syncState.unclear ?? 0 })}</span> : null}
              {syncState?.status === "error" ? <span role="alert">{t("draftSend.contactsLoadPartial", { pending: syncState.pending ?? allWhatsAppDrafts.length })}</span> : null}
              {sendState && !["busy", "queued", "partial"].includes(sendState) ? <span role="alert">{t(`draftSend.errors.${sendState === "whatsapp_unavailable" ? "whatsappUnavailable" : sendState === "whatsapp_monthly_limit" ? "whatsappMonthlyLimit" : sendState === "rate" ? "rate" : sendState}`)}</span> : null}
            </div>
          );
        })() : null}
        {message.at ? <time className="ls-chat__time" dateTime={new Date(message.at).toISOString()}>{formatClock(locale, message.at)}</time> : null}
      </div>
    </li>
  );
}, (prev, next) => prev.message === next.message && prev.grouped === next.grouped && prev.api === next.api && sameSlice(prev.slice, next.slice));


/** Leadtita chat. "panel" = side panel in Lead Suite; "page" = full-screen /leadtita with every capability suggested. */
export function LeadSuiteChat({ onActivity, variant = "panel" }: { onActivity?: () => void; variant?: "panel" | "page" }) {
  const t = useTranslations("leadSuiteChat");
  const { canBilling } = useTeamAccess();
  const locale = useLocale();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState({ value: "", revision: 0 });
  const draftRef = useRef("");
  const [draftHasText, setDraftHasText] = useState(false);
  const [draftMentions, setDraftMentions] = useState<LeadMentionSpan[]>([]);
  const [progress, setProgress] = useState<ToolProgressItem[]>([]);
  const progressRef = useRef<ToolProgressItem[]>([]);
  const requestController = useRef<AbortController | null>(null);
  const assistantMode = useSyncExternalStore(subscribeMode, readMode, () => "seller" as const);
  const permission = useLeadtitaPermission();
  const [messageQuota, setMessageQuota] = useState<MessageQuotaState | null>(null);
  const tc = useTranslations("SendCaps");
  /** "Hoy" por número / cuenta del negocio (todo el equipo) y, si el dueño fijó topes para el vendedor, su uso contra ellos. */
  const sendDetail = (channel: "email" | "whatsapp") => meterLines(messageQuota?.send?.[channel]).map((line) => tc(`meter.${line.key}`, { channel, ...line.values })).join(" · ") || undefined;
  /** Paid plans only have the monthly Gmail cap; the daily one (40) is free-plan only. */
  const gmailLimitKey = messageQuota?.gmail.period === "month" ? "gmailMonthlyLimitReached" : "gmailDailyLimitReached";
  const [mention, setMention] = useState<{ query: string; start: number; end: number } | null>(null);
  const [mentionLeads, setMentionLeads] = useState<MentionLead[]>([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionLoading, setMentionLoading] = useState(false);
  // Los @leads son del negocio activo: al cambiar de negocio se cierra la mención abierta y se descartan sus resultados.
  const businessId = useActiveBusinessId();
  const [mentionBusiness, setMentionBusiness] = useState(businessId);
  if (mentionBusiness !== businessId) {
    setMentionBusiness(businessId);
    setMention(null);
    setMentionLeads([]);
    setMentionLoading(false);
  }
  const [sending, setSending] = useState(false);
  const [messageModelBusy, setMessageModelBusy] = useState<Record<string, boolean>>({});
  const [messageModelError, setMessageModelError] = useState<Record<string, "failed" | "limit">>({});
  const [messageModelDeleteState, setMessageModelDeleteState] = useState<Record<string, "busy" | "done" | "cancelled" | "error">>({});
  const [messageModelDeleteErrors, setMessageModelDeleteErrors] = useState<Record<string, string>>({});
  const messageModelDeletesInFlight = useRef(new Set<string>());
  const [modelChoice, setModelChoice] = useState<Record<string, string>>({});
  const [newModelDraft, setNewModelDraft] = useState<Record<string, { text: string }>>({});
  const [modelChoiceError, setModelChoiceError] = useState<Record<string, boolean>>({});
  // Un solo pedido compartido con el panel Lead Suite (caché SWR): { texto -> id } derivado de los modelos guardados.
  const modelsSwr = useSwr(messageModelsQuery());
  const { mutate: mutateModels, refresh: refreshModels } = modelsSwr;
  const messageModels = useMemo<Record<string, string>>(() => Object.fromEntries((modelsSwr.data?.items ?? []).filter((item) => typeof item.id === "string" && typeof item.text === "string").map((item) => [item.text, item.id])), [modelsSwr.data]);
  const addModelToCache = (model: { id: string; text: string; name?: string }) => {
    mutateModels((data) => ({ ...data, items: [...data.items.filter((item) => item.id !== model.id), { id: model.id, name: model.name ?? "", text: model.text, isDefault: false } satisfies MessageModel] }));
    refreshModels();
  };
  const removeModelFromCache = (match: (item: MessageModel) => boolean) => {
    mutateModels((data) => ({ ...data, items: data.items.filter((item) => !match(item)) }));
    refreshModels();
  };
  const toggleMessageModel = async (key: string, text: string) => {
    if (messageModelBusy[key]) return;
    setMessageModelBusy((current) => ({ ...current, [key]: true }));
    setMessageModelError((current) => { const next = { ...current }; delete next[key]; return next; });
    try {
      const existingId = messageModels[text];
      const response = existingId
        ? await fetch(`/api/lead-suite/chat/message-models?id=${encodeURIComponent(existingId)}`, { method: "DELETE" })
        : await fetch("/api/lead-suite/chat/message-models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { code?: string } | null;
        throw new Error(data?.code === "message_model_limit" ? "message_model_limit" : "message_model_save_failed");
      }
      if (existingId) removeModelFromCache((item) => item.id === existingId);
      else {
        const data = await response.json() as { item?: { id?: string; text?: string } };
        if (!data.item?.id || !data.item.text) throw new Error("message_model_response_invalid");
        addModelToCache({ id: data.item.id, text: data.item.text });
      }
    } catch (error) {
      setMessageModelError((current) => ({ ...current, [key]: error instanceof Error && error.message === "message_model_limit" ? "limit" : "failed" }));
    } finally {
      setMessageModelBusy((current) => ({ ...current, [key]: false }));
    }
  };
  const deleteMessageModel = async (action: Extract<ChatAction, { type: "message_model_delete_confirmation" }>, cardKey: string) => {
    if (messageModelDeletesInFlight.current.has(action.id)) return;
    messageModelDeletesInFlight.current.add(action.id);
    setMessageModelDeleteErrors((current) => { const next = { ...current }; delete next[cardKey]; return next; });
    setMessageModelDeleteState((current) => ({ ...current, [cardKey]: "busy" }));
    try {
      const response = await fetch(`/api/lead-suite/chat/message-models?id=${encodeURIComponent(action.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(response.status === 404 ? "not_found" : "delete_failed");
      removeModelFromCache((item) => item.id === action.id);
      setMessageModelDeleteState((current) => ({ ...current, [cardKey]: "done" }));
    } catch (error) {
      const code = error instanceof Error && error.message === "not_found" ? "notFound" : "failed";
      setMessageModelDeleteState((current) => ({ ...current, [cardKey]: "error" }));
      setMessageModelDeleteErrors((current) => ({ ...current, [cardKey]: t(`messageModelDelete.errors.${code}`) }));
    } finally {
      messageModelDeletesInFlight.current.delete(action.id);
    }
  };
  const cancelMessageModelDelete = (cardKey: string) => setMessageModelDeleteState((current) => ({ ...current, [cardKey]: "cancelled" }));
  const [failed, setFailed] = useState<FailedRequest | null>(null);
  // The model could not answer this conversation (too long / empty reply): offer a fresh chat instead of a retry loop.
  const [contextFull, setContextFull] = useState(false);
  const [aiLimit, setAiLimit] = useState<AiLimitCode | null>(null);
  const [cards, setCards] = useState<Record<string, CardState | "stale">>({});
  /** Translated reason of a failed confirmation, per card token. */
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  /** Review state of batch-send cards (kept recipients, edited messages, "I reviewed them" check), per token. */
  const [batchReviews, setBatchReviews] = useState<Record<string, BatchReviewState>>({});
  /** "Programar" time chosen on a send card (null = send now); cards without an entry use the time Leadtita proposed, if any. */
  const [scheduleAt, setScheduleAt] = useState<Record<string, string | null>>({});
  const scheduleOf = (token: string, extra: ChangeExtra) => scheduleFor(scheduleAt, token, extra);
  /** Account credits (session cache), to warn on search cards before confirming. null until known. */
  const [balance, setBalance] = useState<number | null>(null);
  /** Edits the user made on an email/meeting card before confirming (sent with the confirmation, re-validated server-side). */
  const [cardEdits, setCardEdits] = useState<Record<string, Record<string, string | boolean>>>({});
  const editOf = (token: string, extra: ChangeExtra) => editFor(cardEdits[token], extra);
  const setEdit = (token: string, key: string, value: string | boolean) => setCardEdits((current) => ({ ...current, [token]: { ...current[token], [key]: value } }));
  const [copied, setCopied] = useState<string | null>(null);
  // "busy" while preparing; otherwise the error key shown under the send button.
  const [draftSendState, setDraftSendState] = useState<Record<string, string>>({});
  const [draftWhatsappRefs, setDraftWhatsappRefs] = useState<Record<string, string>>({});
  const [draftBatchState, setDraftBatchState] = useState<Record<number, string>>({});
  const [draftBatchQueued, setDraftBatchQueued] = useState<Record<number, number>>({});
  const [draftBatchSync, setDraftBatchSync] = useState<Record<number, { status: "busy" | "done" | "error"; loaded?: number; replied?: number; automatic?: number; human?: number; unclear?: number; pending?: number }>>({});
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const draftEditsRef = useRef<Record<string, string>>({});
  const draftEditEmptyRef = useRef<Record<string, boolean>>({});
  const [draftEditEmpty, setDraftEditEmpty] = useState<Record<string, boolean>>({});
  const [draftEditing, setDraftEditing] = useState<Record<string, boolean>>({});
  const [draftRegeneration, setDraftRegeneration] = useState<Record<string, { open?: boolean; guide?: string; busy?: boolean; error?: boolean }>>({});
  const [chips, setChips] = useState<AttachmentChip[]>([]);
  const narrow = useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW_QUERY).matches, () => false);
  const [dragging, setDragging] = useState(false);
  const [leadDragging, setLeadDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mentionMirrorRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const introRef = useRef<HTMLLIElement>(null);
  // Page empty state: the composer's top before the first send (FLIP origin) so it can slide down to its resting place.
  const composerFlip = useRef<number | null>(null);
  const mentionRequest = useRef(0);
  /** Start index of an "@" closed with Esc, so further typing doesn't reopen it. */
  const mentionDismissed = useRef<number | null>(null);
  /** Multi-word query that returned nothing: longer text after it is a sentence, not a name. */
  const mentionDeadEnd = useRef<string | null>(null);
  const refreshMessageQuota = useCallback(async () => {
    try {
      const response = await fetch("/api/lead-suite/chat/usage", { cache: "no-store" });
      if (!response.ok) return;
      setMessageQuota(await response.json() as MessageQuotaState);
    } catch {
      // Quota meters are informative; sending remains protected by the server-side quota.
    }
  }, []);
  useEffect(() => {
    void refreshMessageQuota();
    const interval = window.setInterval(() => void refreshMessageQuota(), 60_000);
    return () => window.clearInterval(interval);
  }, [refreshMessageQuota]);

  useEffect(() => {
    const requestId = ++mentionRequest.current;
    if (!mention) return;
    const query = mention.query.trim();
    // Empty "@" lists recent leads right away; typing is debounced.
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/lead-suite/leads?mention=1&q=${encodeURIComponent(query)}`, { cache: "no-store" });
        const data = response.ok ? await response.json() as { items?: MentionLead[]; businessId?: string } : null;
        if (mentionRequest.current !== requestId || !isForActiveBusiness(businessId, data?.businessId)) return;
        const items = data?.items ?? [];
        setMentionLeads(items);
        if (!items.length && query.includes(" ")) mentionDeadEnd.current = query;
      } catch {
        if (mentionRequest.current === requestId) setMentionLeads([]);
      } finally {
        if (mentionRequest.current === requestId) setMentionLoading(false);
      }
    }, query ? 140 : 0);
    return () => window.clearTimeout(timer);
  }, [mention, businessId]);

  /** `spans`: mentions already shifted for `value` (state may not have caught up yet). */
  const draftMentionsRef = useRef(draftMentions);
  const setMentions = (spans: LeadMentionSpan[]) => {
    draftMentionsRef.current = spans;
    setDraftMentions(spans);
  };
  const setDraftValue = (value: string) => {
    draftRef.current = value;
    setDraftHasText(Boolean(value.trim()));
    setDraft((current) => ({ value, revision: current.revision + 1 }));
  };

  const updateMention = (value: string, caret: number, spans = draftMentionsRef.current) => {
    // Names may contain spaces ("@café central"); the query ends at a newline, another "@" or 40 chars.
    const match = value.slice(0, caret).match(/(?:^|\s)@((?:[^\s@][^@\n]{0,39})?)$/);
    const query = match?.[1] ?? "";
    const start = caret - query.length - 1;
    const deadEnd = mentionDeadEnd.current;
    // Skip finished mentions, an "@" the user dismissed with Esc, and sentences that already stopped matching.
    if (!match || spans.some((span) => span.start === start) || mentionDismissed.current === start || (deadEnd && query.includes(" ") && query.trim().startsWith(deadEnd))) {
      if (mention !== null) setMention(null);
      if (mentionLeads.length) setMentionLeads([]);
      if (mentionLoading) setMentionLoading(false);
      return;
    }
    mentionDeadEnd.current = null;
    setMentionLoading(true);
    setMention({ query, start, end: caret });
    setMentionIndex(0);
  };

  const updateDraft = (value: string, caret: number) => {
    const currentDraft = draftRef.current;
    const currentMentions = draftMentionsRef.current;
    let prefix = 0;
    while (prefix < currentDraft.length && prefix < value.length && currentDraft[prefix] === value[prefix]) prefix += 1;
    let oldEnd = currentDraft.length;
    let newEnd = value.length;
    while (oldEnd > prefix && newEnd > prefix && currentDraft[oldEnd - 1] === value[newEnd - 1]) { oldEnd -= 1; newEnd -= 1; }
    const delta = newEnd - oldEnd;
    const spans = currentMentions.flatMap((span) => {
      if (oldEnd <= span.start) return [{ ...span, start: span.start + delta, end: span.end + delta }];
      if (prefix >= span.end) return [span];
      return [];
    });
    const mentionsChanged = spans.length !== currentMentions.length || spans.some((span, index) => span !== currentMentions[index]);
    if (mentionDismissed.current !== null && !value.startsWith("@", mentionDismissed.current)) mentionDismissed.current = null;
    if (mentionsChanged) setMentions(spans);
    draftRef.current = value;
    setDraftHasText(Boolean(value.trim()));
    updateMention(value, caret, spans);
  };

  // Leadtita sidebar: clicking a lead appends "@Lead " to the draft as a real mention span.
  // ponytail: always at the end; clicking the sidebar blurs the composer, so the caret position isn't meaningful.
  useEffect(() => {
    const onMention = (event: Event) => {
      const lead = (event as CustomEvent<{ id?: unknown; name?: unknown }>).detail;
      if (typeof lead?.id !== "string" || typeof lead.name !== "string" || !lead.name) return;
      const currentDraft = draftRef.current;
      const start = currentDraft.length + (currentDraft && !/\s$/.test(currentDraft) ? 1 : 0);
      const tag = `@${lead.name}`;
      const next = `${currentDraft}${start > currentDraft.length ? " " : ""}${tag} `;
      if (next.length > MAX_CHARS) return;
      setMentions([...draftMentionsRef.current, { start, end: start + tag.length, leadId: lead.id, name: lead.name }]);
      setDraftValue(next);
      setMention(null);
      const input = inputRef.current;
      requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(next.length, next.length); });
    };
    window.addEventListener(MENTION_LEAD_EVENT, onMention);
    return () => window.removeEventListener(MENTION_LEAD_EVENT, onMention);
  }, []);

  /** Backspace right after a mention removes it whole instead of leaving a broken "@Nam". */
  const removeMentionBefore = (input: HTMLTextAreaElement) => {
    const caret = input.selectionStart;
    const currentMentions = draftMentionsRef.current;
    const currentDraft = draftRef.current;
    const span = input.selectionEnd === caret ? currentMentions.find((item) => item.end === caret) : undefined;
    if (!span) return false;
    const length = span.end - span.start;
    setMentions(currentMentions.filter((item) => item !== span).map((item) => item.start >= span.end ? { ...item, start: item.start - length, end: item.end - length } : item));
    setDraftValue(`${currentDraft.slice(0, span.start)}${currentDraft.slice(span.end)}`);
    setMention(null);
    requestAnimationFrame(() => input.setSelectionRange(span.start, span.start));
    return true;
  };

  const chooseMention = (lead: MentionLead) => {
    if (!mention) return;
    const input = inputRef.current;
    // Trailing space so the user keeps typing; the next Backspace deletes it, the one after the whole mention.
    const currentDraft = draftRef.current;
    const after = currentDraft.slice(mention.end);
    const spacer = /^\s/.test(after) ? "" : " ";
    const next = `${currentDraft.slice(0, mention.start)}@${lead.name}${spacer}${after}`;
    const end = mention.start + lead.name.length + 1;
    const caret = end + spacer.length;
    const delta = caret - mention.end;
    setMentions([
      ...draftMentionsRef.current.flatMap((span) => {
        if (mention.end <= span.start) return [{ ...span, start: span.start + delta, end: span.end + delta }];
        if (mention.start >= span.end) return [span];
        return [];
      }),
      { start: mention.start, end, leadId: lead.id, name: lead.name },
    ].sort((a, b) => a.start - b.start));
    setDraftValue(next);
    setMention(null);
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(caret, caret); });
  };

  /**
   * Keep the composer ready to type without stealing focus: skipped while the user types in another field or selects
   * text, and on touch screens (it would open the keyboard) unless `afterSend`.
   */
  const focusComposer = (afterSend = false) => {
    const input = inputRef.current;
    if (!input || document.activeElement === input) return;
    if (!afterSend && window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;
    if (window.getSelection()?.toString()) return;
    input.focus({ preventScroll: true });
  };

  // Empty composer cycles the default placeholder and usage tips; paused while typing (placeholder hidden anyway).
  const placeholderTips = t.raw("placeholderTips") as string[];
  const [tipIndex, setTipIndex] = useState(0);
  const draftEmpty = !draftHasText;
  useEffect(() => {
    if (!draftEmpty) return;
    const interval = window.setInterval(() => setTipIndex((index) => (index + 1) % (placeholderTips.length + 1)), 6000);
    return () => window.clearInterval(interval);
  }, [draftEmpty, placeholderTips.length]);

  // Composer grows with its content up to 8 lines, then scrolls inside with a fade at the bottom edge.
  const [fade, setFade] = useState(false);
  const updateFade = () => {
    const input = inputRef.current;
    if (input && mentionMirrorRef.current) mentionMirrorRef.current.scrollTop = input.scrollTop;
    setFade(Boolean(input && input.scrollHeight - input.scrollTop - input.clientHeight > 2));
  };

  // Follow new messages only while the reader is at the bottom (or just sent one); otherwise offer "new messages".
  const [unseen, setUnseen] = useState(false);
  const atBottom = useRef(true);
  /** Last own message already scrolled to: progress/reply updates of the same turn must not count as "just sent". */
  const followedOwnId = useRef<number | null>(null);
  /** Pixels between the viewport bottom and the end of the log; the log itself, or the page when the log doesn't scroll (auto-height layouts). */
  const distanceFromEnd = () => {
    const log = listRef.current;
    if (!log) return 0;
    if (log.scrollHeight > log.clientHeight + 1) return log.scrollHeight - log.scrollTop - log.clientHeight;
    const last = log.lastElementChild;
    return last ? last.getBoundingClientRect().bottom - window.innerHeight : 0;
  };
  const scrollToEnd = (behavior: ScrollBehavior) => {
    const log = listRef.current;
    if (!log) return;
    const smooth = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : behavior;
    // When the log doesn't scroll on its own (auto-height layouts), bring its last item into view instead.
    if (log.scrollHeight <= log.clientHeight + 1) log.lastElementChild?.scrollIntoView({ block: "end", behavior: smooth });
    else log.scrollTo({ top: log.scrollHeight, behavior: smooth });
    atBottom.current = true;
    setUnseen(false);
  };
  useEffect(() => {
    const log = listRef.current;
    if (!log) return;
    const onScroll = () => {
      atBottom.current = distanceFromEnd() < STICK_TO_BOTTOM_PX;
      if (atBottom.current) setUnseen(false);
    };
    log.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { log.removeEventListener("scroll", onScroll); window.removeEventListener("scroll", onScroll); };
  }, []);
  useEffect(() => {
    if (!messages.length && !sending) return;
    const last = messages[messages.length - 1];
    const ownMessage = last?.role === "user" && last.id !== followedOwnId.current;
    if (last?.role === "user") followedOwnId.current = last.id;
    // Instant while content streams in (smooth scrolling toward a moving end would fight the next update).
    if (ownMessage || atBottom.current) scrollToEnd(ownMessage ? "smooth" : "auto");
    else setUnseen(true);
  }, [messages, sending, failed, progress]);

  // A reply that asks for a decision (Yes/No card or lead options) focuses that decision; otherwise the composer.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role !== "assistant") return;
    if (last.actions?.some((action) => action.type === "pending_change")) {
      listRef.current?.querySelector<HTMLButtonElement>(".ls-chat__action-primary:not(:disabled)")?.focus({ preventScroll: true });
    } else if (last.actions?.some((action) => action.type === "lead_candidates")) {
      listRef.current?.querySelector<HTMLButtonElement>(".ls-chat__options button:not(:disabled)")?.focus({ preventScroll: true });
    } else focusComposer();
  }, [messages]);

  // Mounting /leadtita, or the Lead Suite panel becoming visible (opened/expanded), focuses the composer.
  useEffect(() => {
    const form = formRef.current;
    if (!form || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && !visible) focusComposer();
      visible = Boolean(entry?.isIntersecting);
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, []);

  const appendAssistant = (content: string, actions?: ChatAction[]) =>
    setMessages((current) => [...current, { id: nextId.current++, role: "assistant" as const, content, at: timestamp(), ...(actions?.length ? { actions } : {}) }].slice(-MAX_STORED_MESSAGES));

  const [results, setResults] = useState<Record<string, ResultState>>({});
  const [analysisProgress, setAnalysisProgress] = useState<Record<string, { completed: number; total: number; active: string[] }>>({});
  const [draftBatchPickerOpen, setDraftBatchPickerOpen] = useState<Record<string, boolean>>({});
  const [savingLeadIds, setSavingLeadIds] = useState<ReadonlySet<string>>(() => new Set());
  const [leadPains, setLeadPains] = useState<Record<string, LeadPainState>>({});
  const [leadEnrich, setLeadEnrich] = useState<Record<string, "busy" | "error">>({});
  // Full lead lists of delivered batches (result cards and the "see more" modal), fetched once per batch.
  const [batchLeads, setBatchLeads] = useState<Record<string, RowLead[]>>({});
  // Ignore a batch fetch that started before a newer analysis response arrived.
  const batchLeadsRevision = useRef<Record<string, number>>({});
  const requestedBatches = useRef(new Set<string>());
  const refreshedBatches = useRef(new Set<string>());
  const [modal, setModal] = useState<{ batchId: string; kind: PendingKind; count: number } | null>(null);
  const [modalQuery, setModalQuery] = useState("");
  const modalRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    for (const message of messages) {
      for (const action of message.actions ?? []) {
        if (action.type === "batch_updated") {
          const key = `${message.id}:${action.batchId}`;
          if (refreshedBatches.current.has(key)) continue;
          refreshedBatches.current.add(key);
          // Fresh copy of a batch Leadtita just changed (only when its card is on screen).
          if (requestedBatches.current.has(action.batchId)) {
            const revision = batchLeadsRevision.current[action.batchId] ?? 0;
            fetch(`/api/leads?batchId=${encodeURIComponent(action.batchId)}`, { cache: "no-store" })
              .then((response) => (response.ok ? response.json() : null))
              .then((payload: { leads?: Lead[] } | null) => {
                if (Array.isArray(payload?.leads) && (batchLeadsRevision.current[action.batchId] ?? 0) === revision) {
                  setBatchLeads((current) => ({ ...current, [action.batchId]: payload.leads!.map(rowFromLead) }));
                }
              })
              .catch(() => undefined);
          }
          continue;
        }
        if (action.type !== "batch_result" || requestedBatches.current.has(action.batchId)) continue;
        requestedBatches.current.add(action.batchId);
        const revision = batchLeadsRevision.current[action.batchId] ?? 0;
        fetch(`/api/leads?batchId=${encodeURIComponent(action.batchId)}`, { cache: "no-store" })
          .then((response) => (response.ok ? response.json() : null))
          .then((payload: { leads?: Lead[] } | null) => {
            if (Array.isArray(payload?.leads) && (batchLeadsRevision.current[action.batchId] ?? 0) === revision) setBatchLeads((current) => ({ ...current, [action.batchId]: payload.leads!.map(rowFromLead) }));
            else requestedBatches.current.delete(action.batchId);
          })
          .catch(() => requestedBatches.current.delete(action.batchId));
      }
    }
  }, [messages]);
  useEffect(() => {
    const dialog = modalRef.current;
    if (modal && dialog && !dialog.open) dialog.showModal();
  }, [modal]);
  // "Ver propuesta": the lead's pains + proposals in a modal (can open on top of the batch modal).
  const [proposalLead, setProposalLead] = useState<{ id: string; name: string; pains: Pain[]; proposals: Proposal[] } | null>(null);
  const proposalRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = proposalRef.current;
    if (proposalLead && dialog && !dialog.open) dialog.showModal();
  }, [proposalLead]);
  // "Analizar dolores" (lead or batch) asks the focus first, prefilled with the saved service; a changed focus is saved as the service.
  const [focusAsk, setFocusAsk] = useState<{ batchId: string; leadId?: string; value: string } | null>(null);
  const focusRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = focusRef.current;
    if (focusAsk && dialog && !dialog.open) dialog.showModal();
  }, [focusAsk]);
  // Móvil: sube el bottom sheet por encima del teclado virtual (visualViewport).
  const focusOpen = focusAsk !== null;
  useEffect(() => {
    const dialog = focusRef.current;
    const viewport = window.visualViewport;
    if (!focusOpen || !dialog || !viewport) return;
    const sync = () => dialog.style.setProperty("--ls-kb", `${Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))}px`);
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => { viewport.removeEventListener("resize", sync); viewport.removeEventListener("scroll", sync); };
  }, [focusOpen]);
  // CSV / Sheet attachment: table preview of the first rows.
  const [filePreview, setFilePreview] = useState<AttachmentContext | null>(null);
  const filePreviewRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = filePreviewRef.current;
    if (filePreview && dialog && !dialog.open) dialog.showModal();
  }, [filePreview]);
  // Pain sources: click/keyboard popover anchored to the chip (it holds a link, so not a hover tooltip).
  const [painPop, setPainPop] = useState<{ id: string; pain: Pain } | null>(null);
  const painAnchor = useRef<HTMLElement | null>(null);
  // Service the user sells (commercial profile): the server uses it as the pain-analysis focus; shown on the result card.
  const [serviceOffering, setServiceOffering] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/account/profile", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { profile?: { serviceOffering?: string } } | null) => setServiceOffering(data?.profile?.serviceOffering ?? ""))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  // ───────── Persistent history (server = source of truth, this browser = per-account cache) ─────────
  const [userId, setUserId] = useState<string | null>(null);
  // Page variant: the empty-state greeting needs the user's first name, and nothing is shown until the stored conversation is restored
  // (otherwise a returning user would see the centered composer jump to the bottom).
  const [userName, setUserName] = useState("");
  const [booted, setBooted] = useState(variant !== "page");
  // Assigned on hydration (never during render: ids use the clock, which Next forbids while prerendering).
  const [conversationId, setConversationId] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyList, setHistoryList] = useState<{ items: HistoryItem[]; now: number }>({ items: [], now: 0 });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [selectedConversations, setSelectedConversations] = useState<string[]>([]);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [deletingConversations, setDeletingConversations] = useState(false);
  const [historyDeleteError, setHistoryDeleteError] = useState(false);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  // Current conversation id + length, so a late server answer never overwrites what the user did meanwhile.
  const live = useRef({ id: "", length: 0 });
  useEffect(() => { live.current = { id: conversationId, length: messages.length }; }, [conversationId, messages.length]);
  // Latest messages for async flows (MCP confirms outlive renders); writers that need it in the same tick update it too.
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  function hydrate(conversation: Conversation | null, now: number) {
    // Older sessions may hold empty assistant bubbles from failed turns: hide them.
    const restored = (conversation?.messages ?? []).filter((message) => message.role !== "assistant" || message.content || message.actions?.length);
    setConversationId(conversation?.id ?? newConversationId());
    setMessages(restored);
    setCards(conversation ? restoredCards(restored, conversation.extra?.cards ?? {}, now) as Record<string, CardState | "stale"> : {});
    setResults(conversation?.extra?.results ?? {});
    setLeadPains(Object.fromEntries(Object.entries(conversation?.extra?.leadPains ?? {}).filter(([, pain]) => pain.status !== "busy")));
    setFailed(null);
    setContextFull(false);
    setChips([]);
    setUnseen(false);
    atBottom.current = true;
    nextId.current = restored.reduce((max, message) => Math.max(max, message.id), 0) + 1;
    return restored.length;
  }

  // Restore the active conversation once the account is known (accounts sharing a browser never mix): the local cache
  // first for an instant paint, then the server copy if it is newer (another browser/device kept chatting).
  useEffect(() => {
    let current = true;
    getSession().then(async (session) => {
      if (!current) return;
      if (!session.user) { setBooted(true); return; }
      const id = String(session.user.id);
      setBalance(Number(session.user.credits ?? 0));
      setUserName(typeof session.user.name === "string" ? session.user.name.trim().split(/\s+/)[0] ?? "" : "");
      const history = loadHistory<ChatMessage, ConversationExtra>(id);
      const active = history.conversations.find((conversation) => conversation.id === history.activeId) ?? null;
      setUserId(id);
      const length = hydrate(active, timestamp());
      setBooted(true);
      const synced = await syncWithServer<ChatMessage, ConversationExtra>(id, active?.id ?? null, active?.updatedAt ?? 0);
      if (current && synced.activeMissing && live.current.id === active?.id) hydrate(null, timestamp());
      else if (current && synced.conversation && live.current.id === synced.conversation.id && live.current.length === length) hydrate(synced.conversation, timestamp());
    }).catch(() => { if (current) setBooted(true); });
    return () => { current = false; };
  }, []);

  // Save after each change (debounced): local cache at once, server ~1.5 s later; an empty conversation is never stored.
  useEffect(() => {
    if (!userId || !conversationId || !messages.length) return;
    const timer = window.setTimeout(() => {
      const stored = toStored(messages, cards);
      const conversation: Conversation = {
        id: conversationId,
        title: titleOf(messages) || t("untitled"),
        updatedAt: timestamp(),
        messages: stored.messages,
        extra: { cards: stored.cards, results, leadPains },
      };
      saveConversation(userId, conversation);
      scheduleServerSave(userId, conversation);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [userId, conversationId, messages, cards, results, leadPains, t]);

  function startNewChat() {
    if (!messages.length || sending) return;
    if (userId) setActiveConversation(userId, null);
    hydrate(null, timestamp());
    setHistoryOpen(false);
    focusComposer();
  }

  // Leadtita es por negocio: al cambiar el negocio activo (selector del sidebar) se abre un chat nuevo y vacío y se descarta
  // lo del anterior (su turno en vuelo, lotes pedidos con el negocio viejo, modales y el historial abierto).
  const lastBusinessId = useRef(businessId);
  useEffect(() => {
    const previous = lastBusinessId.current;
    lastBusinessId.current = businessId;
    if (!previous || !businessId || previous === businessId) return;
    requestController.current?.abort();
    requestController.current = null;
    setSending(false);
    setBatchLeads({});
    batchLeadsRevision.current = {};
    requestedBatches.current.clear();
    refreshedBatches.current.clear();
    setModal(null);
    setProposalLead(null);
    setFocusAsk(null);
    progressRef.current = [];
    setProgress([]);
    setHistoryOpen(false);
    setHistoryList({ items: [], now: 0 });
    setSelectedConversations([]);
    setConfirmDelete(null);
    setConfirmDeleteSelected(false);
    if (userId) setActiveConversation(userId, null);
    hydrate(null, timestamp());
  // hydrate solo usa setters y refs estables.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  function toggleHistory() {
    if (historyOpen) {
      setHistoryOpen(false);
      focusComposer();
      return;
    }
    // Local cache paints at once; the server list (other browsers/devices) merges in when it answers.
    setHistoryList({ items: userId ? mergeHistory(userId, null) : [], now: timestamp() });
    setConfirmDelete(null);
    setSelectedConversations([]);
    setConfirmDeleteSelected(false);
    setHistoryDeleteError(false);
    setHistoryOpen(true);
    if (!userId) return;
    void fetchConversationList().then((server) => {
      if (server) setHistoryList((list) => ({ ...list, items: mergeHistory(userId, server) }));
    });
  }

  async function openConversation(item: HistoryItem) {
    if (sending || !userId) return;
    if (item.serverUpdatedAt === undefined) {
      const server = await fetchConversationList();
      if (server) {
        const activeItems = mergeHistory(userId, server);
        setHistoryList({ items: activeItems, now: timestamp() });
        if (!activeItems.some((entry) => entry.id === item.id)) return;
      }
    }
    const conversation = await loadConversation<ChatMessage, ConversationExtra>(userId, item);
    if (!conversation) return;
    setActiveConversation(userId, conversation.id);
    hydrate(conversation, timestamp());
    setHistoryOpen(false);
    focusComposer();
  }

  async function removeConversations(ids: string[]) {
    if (!userId || deletingConversations || !ids.length) return;
    setDeletingConversations(true);
    setHistoryDeleteError(false);
    const removed = await deactivateConversations(userId, ids);
    if (!removed) {
      const server = await fetchConversationList();
      if (server) {
        setHistoryList({ items: mergeHistory(userId, server), now: timestamp() });
        const activeIds = new Set(server.map((item) => item.id));
        setSelectedConversations((current) => current.filter((id) => activeIds.has(id)));
      }
      setHistoryDeleteError(true);
      setDeletingConversations(false);
      return;
    }
    const idsToRemove = new Set(ids);
    setHistoryList((current) => ({ ...current, items: current.items.filter((item) => !idsToRemove.has(item.id)) }));
    setSelectedConversations((current) => current.filter((id) => !idsToRemove.has(id)));
    setConfirmDelete(null);
    setConfirmDeleteSelected(false);
    if (idsToRemove.has(conversationId)) hydrate(null, timestamp());
    setDeletingConversations(false);
  }

  function toggleConversationSelection(id: string) {
    setSelectedConversations((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setConfirmDeleteSelected(false);
    setConfirmDelete(null);
  }

  // History groups by calendar day in the user's time zone: today, yesterday, last 7 days, older.
  const historyGroup = (at: number, now: number) => {
    const day = (ms: number) => { const date = new Date(ms); return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000; };
    const days = day(now) - day(at);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "week" : "older";
  };

  const relativeTime = (at: number, now: number) => {
    const minutes = Math.round((at - now) / 60_000);
    const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    if (Math.abs(minutes) < 60) return format.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return format.format(hours, "hour");
    return format.format(Math.round(hours / 24), "day");
  };


  /** One lead through the same pain analysis as the table (/api/analysis with leadId); free, counts toward the free cap. */
  async function analyzeLead(batchId: string, leadId: string, focus: string) {
    setLeadPains((current) => ({ ...current, [leadId]: { status: "busy" } }));
    try {
      const response = await fetch("/api/analysis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, action: "pain_points", leadId, focus }) });
      const payload = await readAnalysisPayload<{ leads?: Lead[] }>(response);
      const lead = payload.leads?.find((item) => item.id === leadId);
      setLeadPains((current) => ({ ...current, [leadId]: { status: "done", ...(lead ? painsOf(lead) : { pains: [], proposals: [] }) } }));
      onActivity?.();
    } catch {
      setLeadPains((current) => ({ ...current, [leadId]: { status: "error" } }));
    }
  }
  function submitFocus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!focusAsk) return;
    const focus = String(new FormData(event.currentTarget).get("focus") ?? "").trim();
    const { batchId, leadId } = focusAsk;
    focusRef.current?.close();
    if (focus !== serviceOffering) {
      setServiceOffering(focus);
      // The analysis gets the focus in its own body, so it never waits on (or depends on) this save.
      void fetch("/api/account/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serviceOffering: focus }) }).catch(() => undefined);
    }
    void (leadId ? analyzeLead(batchId, leadId, focus) : analyzeBatch(batchId, focus));
  }
  const patchResult = (batchId: string, patch: ResultState) => setResults((current) => ({ ...current, [batchId]: { ...current[batchId], ...patch } }));

  async function saveBatchLeads(batchId: string, leadIds?: string[], visibleRows?: RowLead[]) {
    const ids = [...new Set(leadIds ?? (batchLeads[batchId] ?? []).filter((lead) => !lead.saved).map((lead) => lead.id))].filter((id) => /^[a-zA-Z0-9]{15}$/.test(id));
    if (!leadIds && !batchLeads[batchId]?.length) return;
    if (leadIds && !ids.length) return;
    setSavingLeadIds((current) => new Set([...current, ...ids]));
    patchResult(batchId, { save: "busy" });
    try {
      const response = await fetch("/api/lead-suite/leads/saved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(leadIds ? { leadIds: ids, saved: true } : { batchId, saved: true }) });
      const payload = await response.json() as { savedIds?: string[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "save_failed");
      const savedIds = new Set(payload.savedIds ?? []);
      setBatchLeads((current) => ({ ...current, [batchId]: (current[batchId] ?? visibleRows ?? []).map((lead) => savedIds.has(lead.id) ? { ...lead, saved: true } : lead) }));
      patchResult(batchId, { save: savedIds.size >= ids.length ? undefined : "error", saved: savedIds.size });
    } catch {
      patchResult(batchId, { save: "error" });
    } finally {
      setSavingLeadIds((current) => new Set([...current].filter((id) => !ids.includes(id))));
    }
  }

  async function unsaveBatchLeads(batchId: string, visibleRows: RowLead[]) {
    const savedBefore = visibleRows.filter((lead) => lead.saved).length;
    if (!savedBefore) return;
    patchResult(batchId, { save: "busy" });
    try {
      const response = await fetch("/api/lead-suite/leads/saved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, saved: false }) });
      const payload = await response.json() as { savedIds?: string[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "unsave_failed");
      const unsavedIds = new Set(payload.savedIds ?? []);
      setBatchLeads((current) => ({ ...current, [batchId]: (current[batchId] ?? visibleRows).map((lead) => unsavedIds.has(lead.id) ? { ...lead, saved: false } : lead) }));
      const remaining = Math.max(0, savedBefore - unsavedIds.size);
      patchResult(batchId, { save: remaining ? "error" : undefined, saved: remaining });
    } catch {
      patchResult(batchId, { save: "error" });
    }
  }

  async function toggleLeadSaved(batchId: string, lead: RowLead) {
    if (!lead.id || savingLeadIds.has(lead.id)) return;
    setSavingLeadIds((current) => new Set([...current, lead.id]));
    try {
      const saved = !lead.saved;
      const response = await fetch("/api/lead-suite/leads/saved", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId: lead.id, saved }) });
      if (!response.ok) throw new Error("save_failed");
      setBatchLeads((current) => ({ ...current, [batchId]: (current[batchId] ?? []).map((item) => item.id === lead.id ? { ...item, saved } : item) }));
    } catch {
      patchResult(batchId, { save: "error" });
    } finally {
      setSavingLeadIds((current) => new Set([...current].filter((id) => id !== lead.id)));
    }
  }

  async function download(batchId: string, format: "xlsx" | "csv") {
    patchResult(batchId, { download: format, downloadError: false });
    try {
      const response = await fetch(`/api/export/${format}?batchId=${encodeURIComponent(batchId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = response.headers.get("content-disposition")?.match(/filename="?([^";]+)"?/)?.[1] ?? `leadta-${batchId}.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      patchResult(batchId, { download: undefined });
    } catch {
      patchResult(batchId, { download: undefined, downloadError: true });
    }
  }

  /** Same pain analysis as the batch table (/api/analysis); free, it only counts toward the free analysis cap. */
  async function analyzeBatch(batchId: string, focus: string) {
    patchResult(batchId, { analyze: "busy" });
    setAnalysisProgress((current) => ({ ...current, [batchId]: { completed: 0, total: 0, active: [] } }));
    try {
      const response = await fetch("/api/analysis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, action: "pain_points", focus }) });
      const payload = await readAnalysisPayload<{ analyzedCount?: number; totalCount?: number; findingCount?: number; skippedCount?: number; limitedCount?: number; failedCount?: number; leads?: Lead[] }>(response, (event) => setAnalysisProgress((current) => {
        const active = new Set(current[batchId]?.active ?? []);
        if (event.state === "started") active.add(event.leadName);
        else active.delete(event.leadName);
        return { ...current, [batchId]: { completed: event.completed, total: event.total, active: [...active] } };
      }));
      patchResult(batchId, { analyze: "done", analyzed: {
        analyzed: payload.analyzedCount ?? 0,
        total: payload.totalCount ?? batchLeads[batchId]?.length ?? 0,
        findings: payload.findingCount ?? 0,
        skipped: payload.skippedCount ?? 0,
        limited: payload.limitedCount ?? 0,
        failed: payload.failedCount ?? 0,
      } });
      // The response carries the whole batch: rows pick up pains and the "analyzed" mark (also leads with no pains found).
      if (Array.isArray(payload.leads)) {
        batchLeadsRevision.current[batchId] = (batchLeadsRevision.current[batchId] ?? 0) + 1;
        setBatchLeads((current) => ({ ...current, [batchId]: payload.leads!.map(rowFromLead) }));
      }
      onActivity?.();
    } catch {
      patchResult(batchId, { analyze: "error" });
    } finally {
      setAnalysisProgress((current) => { const next = { ...current }; delete next[batchId]; return next; });
    }
  }
  function draftBatchMessages(batchId: string, tags: (Chip | string)[], rows: RowLead[], channel: "whatsapp" | "email") {
    if (sending || !rows.length) return;
    const label = tags.map((tag) => typeof tag === "string" ? tag : tag.label).filter(Boolean).join(", ");
    const names = rows.slice(0, 25).map((lead) => lead.name.slice(0, 100)).join("; ");
    const content = locale === "es"
      ? `Arma una propuesta individual por ${channel === "email" ? "Gmail" : "WhatsApp"} para cada lead con evidencia de dolores ya analizados en el lote ${label ? `"${label}"` : "recién generado"} de ${rows.length} leads. Identifica el lote por estos negocios: ${names}. Reutiliza los análisis guardados, no envíes mensajes y mostrame los borradores para revisarlos.`
      : `Draft one ${channel === "email" ? "Gmail" : "WhatsApp"} message for each lead with analyzed pain evidence in the ${label ? `"${label}"` : "just generated"} batch of ${rows.length} leads. Identify the batch by these businesses: ${names}. Reuse saved analyses, do not send anything, and show me the drafts to review.`;
    setDraftBatchPickerOpen((current) => ({ ...current, [batchId]: false }));
    send(content, { mode: "seller", salesChannel: channel === "email" ? "gmail" : "whatsapp" });
  }
  /**
   * Same email/social enrichment as the batch table (/api/analysis, action "enrichment"): free, capped per account.
   * The response carries every lead of the batch, so the card shows the new emails and profiles right away.
   */
  async function enrich(batchId: string, leadId?: string) {
    if (leadId) setLeadEnrich((current) => ({ ...current, [leadId]: "busy" }));
    else patchResult(batchId, { enrich: "busy", enrichError: "" });
    try {
      const response = await fetch("/api/analysis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, action: "enrichment", ...(leadId ? { leadId } : {}) }) });
      const payload = await readAnalysisPayload<{ leads?: Lead[]; analyzedCount?: number }>(response);
      if (Array.isArray(payload.leads)) setBatchLeads((current) => ({ ...current, [batchId]: payload.leads!.map(rowFromLead) }));
      if (leadId) setLeadEnrich((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== leadId)));
      else patchResult(batchId, { enrich: "done", enriched: payload.analyzedCount ?? 0 });
      onActivity?.();
    } catch (error) {
      if (leadId) setLeadEnrich((current) => ({ ...current, [leadId]: "error" }));
      else patchResult(batchId, { enrich: "error", enrichError: error instanceof Error ? error.message : "" });
    }
  }

  /** Verifies the batch's numbers on WhatsApp (leadta's own linked session; no cost, no need to connect yours). */
  async function checkWhatsApp(batchId: string) {
    patchResult(batchId, { wa: "busy", waError: undefined, waReplaced: undefined });
    try {
      const response = await fetch("/api/lead-suite/leads/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, action: "check" }) });
      if (!response.ok) throw new Error(response.status === 503 ? "unavailable" : response.status === 409 ? "notConnected" : "generic");
      const payload = await response.json() as { statuses: Record<string, "" | "verified" | "none">; verified: number; none: number; unknown: number };
      setBatchLeads((current) => ({ ...current, [batchId]: (current[batchId] ?? []).map((item) => ({ ...item, whatsappStatus: payload.statuses[item.id] ?? item.whatsappStatus })) }));
      patchResult(batchId, { wa: "done", waCounts: { verified: payload.verified, none: payload.none, unknown: payload.unknown } });
    } catch (error) {
      patchResult(batchId, { wa: "error", waError: waErrorOf(error) });
    }
  }

  /** Free replacement of the leads without WhatsApp by new ones that have it. Reloads the batch afterwards. */
  async function replaceNoWhatsApp(batchId: string) {
    patchResult(batchId, { waReplace: "busy", waError: undefined, waReplaced: undefined });
    try {
      const response = await fetch("/api/lead-suite/leads/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batchId, action: "replace" }) });
      if (!response.ok) throw new Error(response.status === 503 ? "unavailable" : response.status === 409 ? "notConnected" : "generic");
      const payload = await response.json() as { replaced: number; remaining: number };
      const list = await fetch(`/api/leads?batchId=${encodeURIComponent(batchId)}`, { cache: "no-store" });
      if (list.ok) {
        const { leads } = await list.json() as { leads?: Lead[] };
        if (Array.isArray(leads)) setBatchLeads((current) => ({ ...current, [batchId]: leads.map(rowFromLead) }));
      }
      patchResult(batchId, { waReplace: "done", waReplaced: { replaced: payload.replaced, remaining: payload.remaining }, waCounts: undefined });
      onActivity?.();
    } catch (error) {
      patchResult(batchId, { waReplace: "error", waError: waErrorOf(error) });
    }
  }

  /** Display extra of a pending card (to rebuild its keyword list on confirm). */
  const pendingExtra = (token: string): ChangeExtra => {
    for (const message of messages) for (const action of message.actions ?? []) if (action.type === "pending_change" && action.token === token) return action.change.extra ?? {};
    return {};
  };

  /** Review rows of a batch-send card; cards saved before the review existed have none. */
  const pendingReview = (token: string): BatchReviewRow[] | undefined => {
    for (const message of messages) for (const action of message.actions ?? []) if (action.type === "pending_change" && action.token === token) return action.change.review;
    return undefined;
  };
  const reviewOf = (token: string, rows: BatchReviewRow[]) => batchReviews[token] ?? initialBatchReview(rows);

  /** `opts.extra`: auto-run cards confirm before `messages` holds them, so pendingExtra can't find their extra yet. */
  async function confirm(token: string, kind: PendingKind, leadName: string, tags: Chip[] = [], opts: { auto?: LeadtitaPermission; extra?: ChangeExtra } = {}) {
    setCards((current) => ({ ...current, [token]: "busy" }));
    try {
      const removed = removedKeywords[token] ?? [];
      const cardExtra = opts.extra ?? pendingExtra(token);
      const reviewRows = BATCH_SEND_KINDS.includes(kind) ? pendingReview(token) : undefined;
      const sendAt = SCHEDULABLE_KINDS.includes(kind) ? scheduleOf(token, cardExtra) : null;
      const response = await fetch("/api/lead-suite/chat/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          conversationId,
          ...(opts.auto ? { auto: opts.auto } : {}),
          ...(removed.length ? { keywords: keywordsOf(cardExtra).filter((keyword) => !removed.includes(keyword)) } : {}),
          ...(EDITABLE_KINDS.includes(kind) ? { edits: (() => {
            const edit = editOf(token, cardExtra);
            return kind === "send_email"
              ? { to: edit.to, subject: edit.subject, body: edit.body }
              : { start: edit.start ? new Date(String(edit.start)).toISOString() : "", durationMinutes: Number(edit.durationMinutes), title: edit.title, invite: edit.invite };
          })() } : {}),
          ...(reviewRows ? { review: batchReviewPayload(reviewOf(token, reviewRows), kind === "send_email_batch" ? "email" : "whatsapp") } : {}),
          ...(sendAt ? { sendAt } : {}),
        }),
      });
      const confirmCode: { code?: string; error?: string } = response.ok ? {} : await response.clone().json().catch(() => ({}));
      if (confirmCode.code === "member_cap_exceeded" || confirmCode.error === "member_cap_exceeded") throw new Error("memberCap");
      if (response.status === 402) {
        notifyInsufficientCredits();
        const { available = 0, required = 0 } = (await response.json().catch(() => ({}))) as { available?: number; required?: number };
        setBalance(available);
        setCardErrors((current) => ({ ...current, [token]: t("confirmErrors.noCredits", { available, required }) }));
        setCards((current) => ({ ...current, [token]: "no_credits" }));
        return;
      }
      if (response.status === 409) {
        const { code } = (await response.json().catch(() => ({}))) as { code?: string };
        if (code === "credit_busy") throw new Error("creditBusy");
        // Over the "Omitir" limits (sends, >30% of credits): back to a normal Yes/No card.
        if (code === "needs_confirmation") {
          setCards((current) => { const next = { ...current }; delete next[token]; return next; });
          return;
        }
        setCards((current) => ({ ...current, [token]: code === "needs_gmail" ? "needs_gmail" : code === "needs_whatsapp" ? "needs_whatsapp" : "stale" }));
        return;
      }
      if (response.status === 410) {
        const { code } = (await response.json().catch(() => ({}))) as { code?: string };
        if (code === "conversation_inactive") {
          if (userId) await deactivateConversations(userId, [conversationId]);
          setHistoryList((current) => ({ ...current, items: current.items.filter((item) => item.id !== conversationId) }));
          hydrate(null, timestamp());
          return;
        }
      }
      if (!response.ok) {
        const { code } = (await response.json().catch(() => ({}))) as { code?: string };
        throw new Error(response.status === 401 ? "session" : code === "gmail_quota" ? "gmailQuota" : code === "whatsapp_unavailable" ? "whatsappUnavailable" : code === "invalid" ? "invalid" : code === "invalid_send_at" ? "invalidSendAt" : code === "schedule_limit" ? "scheduleLimit" : code === "whatsapp_monthly_limit" ? "whatsappMonthlyLimit" : isSendCapCode(code) ? code : response.status === 429 ? "rate" : response.status === 503 ? "service" : "generic");
      }
      const { result } = (await response.json()) as { result?: { leadName?: string; summary?: ConfirmedSummary; next?: ChatAction } };
      const summary = result?.summary ?? {};
      if (summary.charged) setBalance((current) => (current === null ? current : Math.max(0, current - Number(summary.charged))));
      if (summary.refunded) setBalance((current) => (current === null ? current : current + Number(summary.refunded)));
      if (summary.charged || summary.refunded) void refreshSession(); // pill de créditos del sidebar: saldo real del servidor
      void refreshMessageQuota();
      invalidateLeadSuite(); // contacto registrado / estado cambiado / envío confirmado: el panel Lead Suite se revalida
      setCards((current) => ({ ...current, [token]: "done" }));
      // Meta Pixel, only now that the server confirmed: first search ("rubro zona") and first real send (a scheduled one has not gone out yet).
      if (kind === "search_businesses" && userId) {
        const rubro = keywordsOf(cardExtra).filter((keyword) => !removed.includes(keyword))[0] ?? String(cardExtra.label ?? cardExtra.query ?? "");
        trackMetaOnce(userId, "Search", { search_string: `${rubro} ${placeOf(cardExtra)}`.trim() });
      }
      if (OUTREACH_KINDS.includes(kind) && !summary.sendAt && Number(kind === "send_whatsapp_batch" ? summary.queued : summary.delivered) > 0) void trackFirstOutreach();
      if (summary.sendAt) {
        // Scheduled instead of sent: it now lives in "Programados".
        appendAssistant(t("schedule.done", { count: summary.scheduled ?? 0, date: formatTime(summary.sendAt) }));
        window.dispatchEvent(new Event(SCHEDULED_EVENT));
        focusComposer();
        return;
      }
      if (kind === "update_commercial_profile") setServiceOffering(summary.serviceOffering ?? "");
      const count = kind === "import_leads" ? Number(summary.created ?? 0) : summary.delivered ?? 0;
      const resultCard: ChatAction[] = RESULT_KINDS.includes(kind) && summary.batchId && count > 0
        ? [{ type: "batch_result", kind, batchId: summary.batchId, count, charged: summary.charged ?? 0, tags, preview: summary.preview ?? [] }]
        : [];
      appendAssistant(kind === "send_email" && summary.limitReached ? t(gmailLimitKey) : t(`done.${kind}`, {
        lead: result?.leadName || leadName,
        delivered: summary.delivered ?? 0,
        charged: summary.charged ?? 0,
        tags: summary.tags?.join(", ") || "—",
        calendar: summary.calendarUrl ?? "",
        created: Number(summary.created ?? 0),
        skipped: summary.skipped ?? 0,
        failed: summary.failed ?? 0,
        queued: summary.queued ?? 0,
        missing: summary.missing ?? 0,
        kept: summary.kept ?? 0,
        discarded: summary.discarded ?? 0,
        unsaved: summary.unsaved ?? 0,
        refunded: summary.refunded ?? 0,
        href: summary.batchId ? batchHref(kind, summary.batchId) : "/lead-suite?tab=leads&view=lotes",
      }), resultCard);
      // Places the user already had from earlier batches: left out and not charged.
      if (summary.skippedOwned) appendAssistant(t("result.skippedOwned", { count: summary.skippedOwned }));
      if (summary.alreadyRegisteredNote) appendAssistant(summary.alreadyRegisteredNote);
      if (kind === "send_email_batch" && summary.limitReached) appendAssistant(isSendCapCode(summary.limitCode) ? tc(`errors.${summary.limitCode}`) : t(gmailLimitKey));
      onActivity?.();
      focusComposer();
      // Next top-up round for a batch still short of leads. Free rounds run on their own (the server caps them and
      // re-checks the price); a paid one stays as a Yes/No card.
      const next = result?.next;
      if (next?.type === "pending_change" && next.change.kind === "topup_batch") {
        const nextExtra = next.change.extra ?? {};
        const missing = Number(nextExtra.missing ?? 0);
        if (Number(nextExtra.free) === 1) {
          appendAssistant(t("topup.autoRunning", { missing }), [next]);
          await confirm(next.token, "topup_batch", "", actionTags("topup_batch", nextExtra), { extra: nextExtra });
        } else appendAssistant(t("topup.offer", { missing, credits: Number(nextExtra.credits ?? 0) }), [next]);
      }
    } catch (error) {
      const key = isOffline(error) ? "offline" : error instanceof Error && (CONFIRM_ERRORS as readonly string[]).includes(error.message) ? error.message : "generic";
      // Tope de envío que fijó el dueño del negocio: el código dice cuál fue (por cuenta o por vendedor, diario o mensual).
      setCardErrors((current) => ({ ...current, [token]: error instanceof Error && isSendCapCode(error.message) ? tc(`errors.${error.message}`) : t(`confirmErrors.${key}`) }));
      setCards((current) => ({ ...current, [token]: "error" }));
    }
  }

  function cancel(token: string) {
    setCards((current) => ({ ...current, [token]: "cancelled" }));
    appendAssistant(t("cancelled"));
    focusComposer();
  }

  /** Confirms one external MCP proposal. Resolves with the header/body to feed back to the model, or null if it did not run. */
  async function runCustomMcp(action: McpProposal, messageId: number, auto = false): Promise<{ header: string; body: string } | null> {
    const key = action.proposalId;
    setCards((current) => ({ ...current, [key]: "busy" }));
    setCardErrors((current) => { const next = { ...current }; delete next[key]; return next; });
    try {
      const response = await fetch("/api/lead-suite/chat/custom-mcp/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposalId: action.proposalId, conversationId, ...(auto ? { auto: true } : {}) }),
      });
      const payload = await response.json().catch(() => ({})) as { result?: unknown; isError?: unknown; error?: string };
      if (payload.error === "response_too_large") {
        // The tool ran; only its output was too big. Tell the person and the model (same hidden follow-up as any other result).
        setCardErrors((current) => ({ ...current, [key]: t("customMcp.errors.responseTooLarge") }));
        setCards((current) => ({ ...current, [key]: "stale" }));
        return { header: `[Resultado de ${action.serverName}.${action.operation} (error)]
`, body: MCP_RESPONSE_TOO_LARGE_NOTE };
      }
      if (!response.ok || typeof payload.result !== "string") {
        const error = payload.error === "expired" ? "expired"
          : payload.error === "disconnected" || payload.error === "business_changed" || payload.error === "conversation_inactive" ? "disconnected"
          : payload.error === "already_used" ? "alreadyUsed"
          // The remote operation may have been applied: never offer a retry.
          : payload.error === "unknown_outcome" ? "unknownOutcome"
          : payload.error === "forbidden" ? "forbidden"
          : payload.error === "rate_limited" || response.status === 429 ? "rateLimited"
          : "generic";
        setCardErrors((current) => ({ ...current, [key]: t(`customMcp.errors.${error}`) }));
        setCards((current) => ({ ...current, [key]: ["expired", "disconnected", "alreadyUsed", "unknownOutcome", "forbidden"].includes(error) ? "stale" : "error" }));
        return null;
      }
      const result = payload.result;
      const isError = payload.isError === true;
      // Functional update: the confirm can outlive other messages added while it ran.
      const withResult = (list: ChatMessage[]) => list.map((message) => message.id !== messageId ? message : {
        ...message,
        actions: message.actions?.map((item) => item.type === "custom_mcp_proposal" && item.proposalId === action.proposalId ? { ...item, result, resultError: isError } : item),
      });
      setMessages(withResult);
      messagesRef.current = withResult(messagesRef.current);
      setCards((current) => ({ ...current, [key]: isError ? "stale" : "done" }));
      onActivity?.();
      return { header: `[Resultado de ${action.serverName}.${action.operation}${isError ? " (error)" : ""}]\n`, body: result };
    } catch {
      setCardErrors((current) => ({ ...current, [key]: t("customMcp.errors.generic") }));
      setCards((current) => ({ ...current, [key]: "error" }));
      return null;
    }
  }

  /** Hidden turn: Leadtita reads the results and continues the user's task (the server only sees message text). */
  function feedMcpResults(results: { header: string; body: string }[], forConversation: string) {
    // The person may have switched conversation while the confirm ran: never continue in another one.
    if (!results.length || live.current.id !== forConversation) return;
    const followUp: ChatMessage = { id: nextId.current++, role: "user", content: mcpFollowUpContent(results), at: timestamp(), hidden: true };
    const history = [...messagesRef.current, followUp].slice(-MAX_STORED_MESSAGES);
    messagesRef.current = history;
    setMessages((current) => [...current, followUp].slice(-MAX_STORED_MESSAGES));
    void request(history);
  }

  async function confirmCustomMcp(action: McpProposal, messageId: number) {
    const result = await runCustomMcp(action, messageId);
    if (result) feedMcpResults([result], conversationId);
  }

  /** Auto-run (Omitir/Peligro): every eligible proposal in series, then a single follow-up with all the results. */
  async function autoConfirmCustomMcp(proposals: McpProposal[], messageId: number) {
    const results: { header: string; body: string }[] = [];
    for (const proposal of proposals) {
      const result = await runCustomMcp(proposal, messageId, true);
      if (result) results.push(result);
    }
    feedMcpResults(results, conversationId);
  }

  function updateDraftEdit(key: string, value: string) {
    draftEditsRef.current[key] = value;
    const empty = !value.trim();
    if (draftEditEmptyRef.current[key] === empty) return;
    draftEditEmptyRef.current[key] = empty;
    setDraftEditEmpty((current) => ({ ...current, [key]: empty }));
  }

  function commitDraftEdit(key: string, value: string) {
    draftEditsRef.current[key] = value;
    setDraftEdits((current) => current[key] === value ? current : { ...current, [key]: value });
  }

  async function prepareDraftSend(action: Extract<ChatAction, { type: "message_suggestions" }>, draftMessage: { channel: "whatsapp" | "email"; subject: string; text: string }, key: string) {
    setDraftSendState((current) => ({ ...current, [key]: "busy" }));
    try {
      const response = await fetch("/api/lead-suite/chat/draft-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, leadId: action.leadId, channel: draftMessage.channel, subject: draftMessage.subject, text: draftEditsRef.current[key] ?? draftEdits[key] ?? draftMessage.text }),
      });
      const payload = await response.json().catch(() => ({})) as { action?: ChatAction; error?: string };
      if (!response.ok || payload.action?.type !== "pending_change") throw new Error(payload.error ?? "proposal_unavailable");
      if (draftMessage.channel === "whatsapp") {
        const sendResponse = await fetch("/api/lead-suite/chat/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: payload.action.token, conversationId }),
        });
        const sendPayload = await sendResponse.json().catch(() => ({})) as { result?: { summary?: ConfirmedSummary }; code?: string };
        if (!sendResponse.ok) throw new Error(sendPayload.code ?? "generic");
        invalidateLeadSuite();
        const summary = sendPayload.result?.summary;
        const ref = summary?.refs?.[0];
        const accepted = Boolean(ref && (summary?.queuedRefs ? summary.queuedRefs.includes(ref) : Number(summary?.queued ?? 0) > 0));
        if (!accepted) {
          const reason = ref ? summary?.invalidRefs?.find((item) => item.ref === ref)?.reason : undefined;
          setDraftSendState((current) => ({ ...current, [key]: reason || "not_queued" }));
          return;
        }
        setDraftSendState((current) => ({ ...current, [key]: "queued" }));
        void trackFirstOutreach();
        if (ref) setDraftWhatsappRefs((current) => ({ ...current, [key]: ref }));
        appendAssistant(t("draftSend.queued", { lead: action.leadName }));
        void refreshMessageQuota();
        onActivity?.();
        if (ref) void monitorWhatsAppDraft(action, key, ref);
        return;
      }
      appendAssistant(t("draftSend.confirmPrompt", { lead: action.leadName, channel: t(`channels.${draftMessage.channel}`) }), [payload.action]);
      setDraftSendState((current) => { const next = { ...current }; delete next[key]; return next; });
    } catch (error) {
      const code = isOffline(error) ? "offline" : error instanceof Error && [ ...DRAFT_SEND_ERRORS, "whatsapp_unavailable", "whatsapp_monthly_limit", "rate" ].includes(error.message) ? error.message : "generic";
      setDraftSendState((current) => ({ ...current, [key]: code }));
    }
  }

  async function prepareBatchDraftSend(drafts: { action: Extract<ChatAction, { type: "message_suggestions" }>; leadId: string; draftMessage: { channel: "whatsapp" | "email"; subject: string; text: string }; key: string }[], messageId: number) {
    setDraftBatchState((current) => ({ ...current, [messageId]: "busy" }));
    let queued = 0;
    try {
      for (let offset = 0; offset < drafts.length; offset += 10) {
        const chunk = drafts.slice(offset, offset + 10);
        const proposalResponse = await fetch("/api/lead-suite/chat/draft-send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, channel: "whatsapp", items: chunk.map(({ leadId, draftMessage, key }) => ({ leadId, text: draftEditsRef.current[key] ?? draftEdits[key] ?? draftMessage.text })) }),
        });
        const proposal = await proposalResponse.json().catch(() => ({})) as { action?: ChatAction; error?: string; leadIds?: string[] };
        if (!proposalResponse.ok || proposal.action?.type !== "pending_change") throw new Error(proposal.error ?? "proposal_unavailable");
        const confirmResponse = await fetch("/api/lead-suite/chat/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: proposal.action.token, conversationId }),
        });
        const confirmed = await confirmResponse.json().catch(() => ({})) as { result?: { summary?: ConfirmedSummary }; code?: string };
        if (!confirmResponse.ok) throw new Error(confirmed.code ?? "generic");
        invalidateLeadSuite();
        const refs = confirmed.result?.summary?.refs ?? [];
        queued += Number(confirmed.result?.summary?.queued ?? refs.length);
        chunk.forEach((target) => {
          const refIndex = proposal.leadIds?.indexOf(target.leadId) ?? -1;
          const ref = refIndex >= 0 ? refs[refIndex] : undefined;
          if (ref) {
            const summary = confirmed.result?.summary;
            const accepted = Boolean(summary?.queuedRefs ? summary.queuedRefs.includes(ref) : Number(summary?.queued ?? 0) > 0);
            if (accepted) {
              setDraftSendState((current) => ({ ...current, [target.key]: "queued" }));
              setDraftWhatsappRefs((current) => ({ ...current, [target.key]: ref }));
              void monitorWhatsAppDraft(target.action, target.key, ref);
            } else {
              const reason = summary?.invalidRefs?.find((item) => item.ref === ref)?.reason;
              setDraftSendState((current) => ({ ...current, [target.key]: reason || "not_queued" }));
            }
          }
        });
      }
      setDraftBatchQueued((current) => ({ ...current, [messageId]: queued }));
      if (queued) void trackFirstOutreach();
      setDraftBatchState((current) => ({ ...current, [messageId]: queued === drafts.length ? "queued" : queued ? "partial" : "not_queued" }));
      if (queued === drafts.length) appendAssistant(t("draftSend.batchQueued", { count: queued }));
      else if (queued) appendAssistant(t("draftSend.batchPartial", { count: queued }));
      void refreshMessageQuota();
      onActivity?.();
    } catch (error) {
      const code = isOffline(error) ? "offline" : error instanceof Error && [ ...DRAFT_SEND_ERRORS, "whatsapp_unavailable", "whatsapp_monthly_limit", "rate" ].includes(error.message) ? error.message : "generic";
      setDraftBatchState((current) => ({ ...current, [messageId]: queued ? "partial" : code }));
      setDraftBatchQueued((current) => ({ ...current, [messageId]: queued }));
      if (queued) appendAssistant(t("draftSend.batchPartial", { count: queued }));
    }
  }

  async function syncWhatsAppBatch(items: { leadId: string; ref: string; message: string }[], messageId: number) {
    setDraftBatchSync((current) => ({ ...current, [messageId]: { status: "busy" } }));
    try {
      const response = await fetch("/api/lead-suite/contacts/whatsapp-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const payload = await response.json().catch(() => null) as { complete?: boolean; completed?: unknown[]; repliedCount?: number; automaticReplyCount?: number; humanReplyCount?: number; unclearReplyCount?: number; pending?: unknown[] } | null;
      if (!response.ok || !payload) throw new Error("sync_failed");
      setDraftBatchSync((current) => ({
        ...current,
        [messageId]: {
          status: payload.complete ? "done" : "error",
          loaded: payload.completed?.length ?? 0,
          replied: payload.repliedCount ?? 0,
          automatic: payload.automaticReplyCount ?? 0,
          human: payload.humanReplyCount ?? 0,
          unclear: payload.unclearReplyCount ?? 0,
          pending: payload.pending?.length ?? 0,
        },
      }));
    } catch {
      setDraftBatchSync((current) => ({ ...current, [messageId]: { status: "error" } }));
    }
  }

  async function monitorWhatsAppDraft(action: Extract<ChatAction, { type: "message_suggestions" }>, key: string, ref: string) {
    const startedAt = Date.now();
    const maxWatchMs = 24 * 60 * 60_000;
    let attempt = 0;
    while (Date.now() - startedAt < maxWatchMs) {
      const delayMs = attempt === 0 ? 4_500 : attempt === 1 ? 15_000 : attempt === 2 ? 30_000 : 60_000;
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      attempt += 1;
      try {
        const response = await fetch(`/api/integrations/whatsapp/messages/${encodeURIComponent(ref)}`, { cache: "no-store" });
        if (!response.ok) continue;
        const status = await response.json() as { status?: string; connection?: string };
        if (status.status === "sent") {
          setDraftSendState((current) => ({ ...current, [key]: "sent" }));
          appendAssistant(t("draftSend.sent", { lead: action.leadName }));
          return;
        }
        if (status.status === "failed") {
          setDraftSendState((current) => ({ ...current, [key]: "send_failed" }));
          return;
        }
        if (status.status === "unknown") {
          setDraftSendState((current) => ({ ...current, [key]: "not_queued" }));
          return;
        }
        if (status.status === "queued" && status.connection !== "connected") {
          setDraftSendState((current) => ({ ...current, [key]: "waiting_reconnect" }));
          continue;
        }
        if (status.status === "queued") setDraftSendState((current) => ({ ...current, [key]: "queued" }));
      } catch {
        // A brief status outage does not change or resend the queued message.
      }
    }
  }

  function regenerateDraft(action: Extract<ChatAction, { type: "message_suggestions" }>, message: ChatMessage, actionIndex: number, draftIndex: number, channel: "whatsapp" | "email", key: string) {
    if (sending || !action.leadId) return;
    const guide = (draftRegeneration[key]?.guide ?? "").trim().slice(0, 300);
    const content = locale === "es"
      ? `Regenera una sola propuesta nueva para ${action.leadName}, para ${channel === "email" ? "Gmail" : "WhatsApp"}. Usa sus dolores y evidencia ya analizados. Reemplaza la propuesta anterior, no la envíes. Cambia el enfoque y la redacción.${guide ? ` Guía opcional del usuario: ${guide}` : ""}`
      : `Regenerate exactly one new ${channel === "email" ? "Gmail" : "WhatsApp"} draft for ${action.leadName}, using its analyzed pains and evidence. Replace the previous draft; do not send it. Change the angle and wording.${guide ? ` Optional user guidance: ${guide}` : ""}`;
    const history = [...messages, { id: nextId.current++, role: "user" as const, content, at: timestamp() }].slice(-MAX_STORED_MESSAGES);
    setDraftRegeneration((current) => ({ ...current, [key]: { ...current[key], busy: true, error: false } }));
    void request(history, undefined, { mode: "seller", salesChannel: channel === "email" ? "gmail" : "whatsapp" }, { messageId: message.id, actionIndex, draftIndex, leadId: action.leadId, channel });
  }

  async function request(history: ChatMessage[], turnId = newConversationId(), overrides: { mode?: LeadtitaMode; salesChannel?: LeadtitaSalesChannel; messageModelId?: string | null; messageModelChoiceMade?: boolean } = {}, replaceDraft?: DraftReplacement) {
    const controller = new AbortController();
    requestController.current = controller;
    setSending(true);
    setFailed(null);
    setContextFull(false);
    setAiLimit(null);
    progressRef.current = [];
    setProgress([]);
    let failedServers = "";
    try {
      const response = await fetch("/api/lead-suite/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          conversationId,
          turnId,
          messages: withRecentAttachments(history.slice(-MAX_HISTORY)),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          mode: overrides.mode ?? assistantMode,
          salesChannel: overrides.salesChannel ?? null,
          permission,
          ...(overrides.messageModelId !== undefined ? { messageModelId: overrides.messageModelId } : {}),
          ...(overrides.messageModelChoiceMade ? { messageModelChoiceMade: true } : {}),
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { code?: string; error?: string };
        if (payload.code === "member_cap_exceeded" || payload.error === "member_cap_exceeded") throw new Error("member_cap");
        if (payload.code === "context_full") setContextFull(true);
        if (payload.code === "invalid_request") throw new Error("invalid_request");
        if (payload.code === "ai_daily_limit" || payload.code === "ai_rate_limit") setAiLimit(payload.code);
        if (payload.code === "conversation_inactive") {
          if (userId) await deactivateConversations(userId, [conversationId]);
          setHistoryList((current) => ({ ...current, items: current.items.filter((item) => item.id !== conversationId) }));
          hydrate(null, timestamp());
          return;
        }
        throw new Error(response.status === 401 ? "session" : response.status === 429 ? "rate" : response.status >= 500 ? "service" : String(response.status));
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("chat_failed");
      const decoder = new TextDecoder();
      let buffer = "";
      // ponytail: assertion stops TS narrowing to null; consumeFrame assigns it inside a closure.
      let completed = null as { reply?: string; actions?: ChatAction[]; chainDepth?: number; chainLimit?: number; customMcpSkipped?: string[] } | null;
      let streamFailure: string | null = null;
      const consumeFrame = (rawFrame: string) => {
        const lines = rawFrame.replace(/\r\n/g, "\n").split("\n");
        const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
        const payload = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
        if (!event || !payload) return;
        let data: unknown;
        try { data = JSON.parse(payload); } catch { return; }
        if (event === "progress" && data && typeof data === "object") {
          const update = data as { type?: unknown; id?: unknown; name?: unknown; label?: unknown; detail?: unknown };
          if (typeof update.id !== "string" || typeof update.label !== "string") return;
          const status: ToolProgressItem["status"] | null = update.type === "tool_started" ? "running" : update.type === "tool_succeeded" ? "done" : update.type === "tool_failed" ? "failed" : null;
          if (!status) return;
          const current = progressRef.current;
          const index = current.findIndex((item) => item.id === update.id);
          const next = [...current];
          const item = { id: update.id, ...(typeof update.name === "string" ? { name: update.name } : {}), label: update.label, ...(typeof update.detail === "string" && update.detail ? { detail: update.detail } : {}), status };
          if (index < 0) next.push(item);
          else next[index] = { ...next[index], ...item };
          progressRef.current = next;
          setProgress(next);
        } else if (event === "complete" && data && typeof data === "object") {
          completed = data as { reply?: string; actions?: ChatAction[]; chainDepth?: number; chainLimit?: number; customMcpSkipped?: string[] };
        } else if (event === "failure" && data && typeof data === "object" && "code" in data && typeof data.code === "string") {
          streamFailure = data.code === "member_cap_exceeded" ? "member_cap" : data.code;
          if ("servers" in data && typeof data.servers === "string") failedServers = data.servers;
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
        let separator = buffer.indexOf("\n\n");
        while (separator >= 0) {
          consumeFrame(buffer.slice(0, separator));
          buffer = buffer.slice(separator + 2);
          separator = buffer.indexOf("\n\n");
        }
        if (done) break;
      }
      if (buffer.trim()) consumeFrame(buffer);
      if (streamFailure) {
        if (streamFailure === "context_full") setContextFull(true);
        throw new Error(streamFailure);
      }
      if (!completed) throw new Error("chat_failed");
      const actions = Array.isArray(completed.actions) ? completed.actions : [];
      const cardActions = actions.filter((action) => action.type === "pending_change");
      // Chain limit: a result-driven turn at the cap never auto-confirms anything (the server also offers no external tools there).
      const chainCapped = typeof completed.chainDepth === "number" && completed.chainDepth >= (typeof completed.chainLimit === "number" ? completed.chainLimit : MCP_CHAIN_LIMIT);
      // `change.autoAllowed === false`: the turn consumed untrusted content, so the card always waits for the person (any permission).
      const autoActions = chainCapped ? [] : cardActions.filter((action) => runsWithoutAsking(permission, action.change.kind, action.change));
      // An empty reply with a card still needs a line in the history so the model sees its own question next turn.
      const content = completed.reply?.trim() || (cardActions.length ? t(autoActions.length === cardActions.length ? "permissions.running" : "confirmPrompt") : "");
      // Nothing to show: surface the retry state instead of an empty bubble.
      if (!content && !actions.length) {
        setContextFull(true);
        throw new Error("empty_reply");
      }
      if (replaceDraft) {
        const generated = actions.find((action): action is Extract<ChatAction, { type: "message_suggestions" }> => action.type === "message_suggestions" && action.leadId === replaceDraft.leadId);
        const newDraft = generated?.messages.find((draft) => draft.channel === replaceDraft.channel);
        if (!generated || !newDraft) throw new Error("draft_regeneration_failed");
        setMessages((current) => current.map((message) => {
          if (message.id !== replaceDraft.messageId) return message;
          const nextActions = [...(message.actions ?? [])];
          const previous = nextActions[replaceDraft.actionIndex];
          if (previous?.type !== "message_suggestions" || previous.leadId !== replaceDraft.leadId) return message;
          const nextDrafts = [...previous.messages];
          nextDrafts[replaceDraft.draftIndex] = newDraft;
          nextActions[replaceDraft.actionIndex] = { ...previous, painSources: generated.painSources ?? previous.painSources, messages: nextDrafts };
          return { ...message, actions: nextActions };
        }));
        const replacementKey = `${replaceDraft.messageId}-${replaceDraft.actionIndex}-${replaceDraft.draftIndex}`;
        delete draftEditsRef.current[replacementKey];
        delete draftEditEmptyRef.current[replacementKey];
        setDraftEdits((current) => { const next = { ...current }; delete next[replacementKey]; return next; });
        setDraftEditEmpty((current) => { const next = { ...current }; delete next[replacementKey]; return next; });
        setDraftSendState((current) => { const next = { ...current }; delete next[replacementKey]; return next; });
        setDraftEditing((current) => ({ ...current, [replacementKey]: false }));
        setCopied((current) => current === replacementKey ? null : current);
        setDraftRegeneration((current) => ({ ...current, [replacementKey]: { busy: false, open: false, guide: "" } }));
        progressRef.current = [];
        setProgress([]);
        return;
      }
      const replyId = nextId.current++;
      const skippedServers = Array.isArray(completed.customMcpSkipped) ? completed.customMcpSkipped.filter((name): name is string => typeof name === "string" && name.length > 0) : [];
      const nextMessages = [...history, { id: replyId, role: "assistant" as const, content, actions, ...(progressRef.current.length ? { progress: progressRef.current } : {}), ...(skippedServers.length ? { notice: t("customMcp.skipped", { servers: skippedServers.join(", ") }) } : {}), at: timestamp() }].slice(-MAX_STORED_MESSAGES);
      setMessages(nextMessages);
      messagesRef.current = nextMessages;
      // External MCP: "Peligro" runs every proposal, "Omitir" all but sensitive ones (destructive or credentials). Never when
      // the server flagged it `autoAllowed: false` (untrusted content in this turn) or the result chain hit its cap.
      const autoMcp = chainCapped ? [] : actions.filter((action): action is McpProposal => action.type === "custom_mcp_proposal" && action.autoAllowed !== false && (permission === "danger" || (permission === "skip" && !action.sensitive)));
      if (autoMcp.length) void autoConfirmCustomMcp(autoMcp, replyId);
      progressRef.current = [];
      setProgress([]);
      // Permissions "Omitir"/"Peligro": the card runs through the normal confirm flow, so it shows Procesando… then the result.
      // Sequential: confirm appends its own "Listo" message per card, and searches share the credit lock.
      if (autoActions.length) void (async () => {
        for (const action of autoActions) {
          const { kind, leadName, extra = {} } = action.change;
          await confirm(action.token, kind, leadName, actionTags(kind, extra), { auto: permission, extra });
        }
      })();
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof Error ? error.message : "chat_failed";
      if (replaceDraft) {
        setDraftRegeneration((current) => ({ ...current, [`${replaceDraft.messageId}-${replaceDraft.actionIndex}-${replaceDraft.draftIndex}`]: { ...current[`${replaceDraft.messageId}-${replaceDraft.actionIndex}-${replaceDraft.draftIndex}`], busy: false, error: true } }));
        progressRef.current = [];
        setProgress([]);
        return;
      }
      if (code === "context_full") setContextFull(true);
      progressRef.current = progressRef.current.map((item) => item.status === "running" ? { ...item, status: "failed" } : item);
      setProgress(progressRef.current);
      const reason: SendFailure = isOffline(error) ? "offline" : code === "turn_in_progress" ? "busy" : code === "session" || code === "member_cap" || code === "rate" || code === "service" || code === "result_too_large" || code === "too_many_actions" || code === "result_invalid" || code === "invalid_request" || code === "mcp_schema" || code === "ai_unavailable" ? code : "error";
      setFailed({ history, turnId, reason, servers: failedServers });
      focusComposer();
    } finally {
      if (requestController.current === controller) {
        requestController.current = null;
        setSending(false);
      }
      // Each sent message moves the AI counter (and replies may have sent Gmail/WhatsApp).
      void refreshMessageQuota();
    }
  }

  function stopRequest() {
    requestController.current?.abort();
    requestController.current = null;
    progressRef.current = progressRef.current.map((item) => item.status === "running" ? { ...item, status: "failed" } : item);
    setProgress(progressRef.current);
    setSending(false);
  }

  function send(text: string, overrides?: { mode?: LeadtitaMode; salesChannel?: LeadtitaSalesChannel; messageModelId?: string | null; messageModelChoiceMade?: boolean }) {
    const attachments = chips.flatMap((chip) => (chip.status === "ready" && chip.context ? [chip.context] : []));
    const content = (text.trim() || (attachments.length ? t("attachmentDefaultPrompt") : "")).slice(0, MAX_CHARS);
    if (!content || sending || chips.some((chip) => chip.status === "uploading")) return;
    const currentDraft = draftRef.current;
    const currentMentions = draftMentionsRef.current;
    const leadingWhitespace = text === currentDraft ? text.length - text.trimStart().length : 0;
    const selectedMentions = text === currentDraft ? currentMentions
      .filter((span) => span.start >= leadingWhitespace && span.end <= leadingWhitespace + content.length)
      .map((span) => ({ ...span, start: span.start - leadingWhitespace, end: span.end - leadingWhitespace })) : [];
    const history = [...messages, { id: nextId.current++, role: "user" as const, content, at: timestamp(), ...(selectedMentions.length ? { leadMentions: selectedMentions } : {}), ...(attachments.length ? { attachments } : {}) }].slice(-MAX_STORED_MESSAGES);
    captureComposerFlip();
    setMessages(history);
    setDraftValue("");
    setMentions([]);
    setChips([]);
    focusComposer(true);
    void request(history, undefined, overrides);
  }

  /** First message of an empty page: remember where the composer is and fade out a copy of the greeting + shortcuts. */
  function captureComposerFlip() {
    const form = formRef.current;
    const intro = introRef.current;
    if (variant !== "page" || messages.length > 0 || !form || !intro || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    composerFlip.current = form.getBoundingClientRect().top;
    const rect = intro.getBoundingClientRect();
    const ghost = intro.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("data-onboarding");
    ghost.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, { position: "fixed", top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, margin: "0", pointerEvents: "none", zIndex: "1" });
    form.parentElement?.appendChild(ghost);
    ghost.animate({ opacity: [1, 0] }, { duration: 200, easing: "ease-out", fill: "forwards" }).onfinish = () => ghost.remove();
  }

  // FLIP: after the first message the composer sits at the bottom; animate it from where it was with transform only.
  useLayoutEffect(() => {
    const from = composerFlip.current;
    const form = formRef.current;
    if (from === null || !messages.length || !form) return;
    composerFlip.current = null;
    const delta = from - form.getBoundingClientRect().top;
    if (Math.abs(delta) < 2) return;
    form.animate({ transform: [`translateY(${delta}px)`, "translateY(0)"] }, { duration: 450, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }, [messages.length]);

  // Connection state reported by ChatControls: true/false when known, null while loading or when the channel isn't offered.
  const [channelsReady, setChannelsReady] = useState<Record<"whatsapp" | "gmail", boolean | null>>({ whatsapp: null, gmail: null });
  function runShortcut(shortcut: PageShortcut, text: string) {
    writeMode(shortcut.mode);
    if (shortcut.channel && channelsReady[shortcut.channel] === false) {
      window.dispatchEvent(new CustomEvent(OPEN_CHANNEL_CONNECT_EVENT, { detail: shortcut.channel }));
      return;
    }
    send(text, { mode: shortcut.mode, salesChannel: shortcut.channel });
  }

  // "+" menu: upload from the device or attach a connected Google Drive file (same attachment pipeline).
  const [attachMenu, setAttachMenu] = useState<"" | "menu" | "drive">("");
  const attachButtonRef = useRef<HTMLButtonElement>(null);

  async function addDriveFile(file: ConnectedDriveFile) {
    if (chips.filter((chip) => chip.status !== "error").length >= MAX_FILES) return;
    const id = nextId.current++;
    setChips((current) => [...current, { id, name: file.name, size: 0, status: "uploading" }]);
    setAttachMenu("");
    focusComposer();
    try {
      const response = await fetch("/api/lead-suite/chat/attachments/drive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileId: file.id }) });
      const payload = (await response.json().catch(() => ({}))) as { attachment?: AttachmentContext; code?: string };
      if (!response.ok || !payload.attachment) throw new Error(payload.code ?? "failed");
      setChips((current) => current.map((chip) => (chip.id === id ? { ...chip, status: "ready", context: payload.attachment } : chip)));
    } catch (error) {
      const code = error instanceof Error ? error.message : "failed";
      setChips((current) => current.map((chip) => (chip.id === id ? { ...chip, status: "error", error: t(`drive.errors.${["not_connected", "not_found", "forbidden", "too_large", "unsupported"].includes(code) ? code : "failed"}`) } : chip)));
    }
  }

  async function addFiles(files: File[]) {
    if (!files.length) return;
    const room = MAX_FILES - chips.filter((chip) => chip.status !== "error").length;
    const next: AttachmentChip[] = files.map((file, index) => ({
      id: nextId.current++,
      name: file.name || t("pastedImage"),
      size: file.size,
      status: index >= room ? "error" : !acceptedFile(file) ? "error" : file.size > MAX_FILE_BYTES ? "error" : "uploading",
      error: index >= room ? t("attachErrors.count", { max: MAX_FILES }) : !acceptedFile(file) ? t("attachErrors.type") : file.size > MAX_FILE_BYTES ? t("attachErrors.size") : undefined,
    }));
    setChips((current) => [...current, ...next]);
    const uploads = next.map((chip, index) => ({ chip, file: files[index] })).filter(({ chip }) => chip.status === "uploading");
    if (!uploads.length) return;
    const form = new FormData();
    for (const { chip, file } of uploads) form.append("files", file, chip.name);
    try {
      const response = await fetch("/api/lead-suite/chat/attachments", { method: "POST", body: form });
      const payload = (await response.json().catch(() => ({}))) as { code?: string; results?: { attachment?: AttachmentContext; error?: string }[] };
      if (payload.code === "ai_daily_limit") void refreshMessageQuota();
      if (!response.ok || !payload.results) throw new Error(payload.code === "rate" || payload.code === "ai_rate_limit" ? "rate" : payload.code === "ai_daily_limit" ? "aiDaily" : payload.code === "size" ? "size" : "extract");
      setChips((current) => current.map((chip) => {
        const position = uploads.findIndex((upload) => upload.chip.id === chip.id);
        if (position === -1) return chip;
        const result = payload.results![position];
        return result?.attachment
          ? { ...chip, status: "ready", context: result.attachment }
          : { ...chip, status: "error", error: t(`attachErrors.${["type", "size", "empty"].includes(result?.error ?? "") ? result!.error : "extract"}`) };
      }));
    } catch (error) {
      const code = error instanceof Error && (error.message === "rate" || error.message === "size" || error.message === "aiDaily") ? error.message : "extract";
      setChips((current) => current.map((chip) => (uploads.some((upload) => upload.chip.id === chip.id) ? { ...chip, status: "error", error: t(`attachErrors.${code}`) } : chip)));
    }
  }

  // Drag & drop over the whole chat: a depth counter keeps nested dragenter/dragleave from flickering the overlay.
  const dragDepth = useRef(0);
  // Files show the attach overlay; a lead dragged from the Leadtita sidebar only highlights the composer.
  const dragKind = (event: DragEvent) => event.dataTransfer.types.includes("Files") ? "files" : event.dataTransfer.types.includes(LEAD_DRAG_TYPE) ? "lead" : null;
  function endDrag() {
    dragDepth.current = 0;
    setDragging(false);
    setLeadDragging(false);
  }
  function onDragEnter(event: DragEvent) {
    const kind = dragKind(event);
    if (!kind) return;
    event.preventDefault();
    dragDepth.current += 1;
    if (kind === "files") setDragging(true);
    else setLeadDragging(true);
  }
  function onDragOver(event: DragEvent) {
    if (!dragKind(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }
  function onDragLeave(event: DragEvent) {
    if (!dragKind(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) endDrag();
  }
  function onDrop(event: DragEvent) {
    const kind = dragKind(event);
    if (!kind) return;
    // Also stops the textarea from inserting the plain-text fallback ("@Lead") on its own.
    event.preventDefault();
    endDrag();
    if (kind === "files") { void addFiles([...event.dataTransfer.files]); return; }
    const lead = readDraggedLead(event.dataTransfer);
    if (lead) requestLeadMention(lead);
  }
  // Cancel paths the section never hears about: Esc, leaving the window, or dropping elsewhere on the page.
  useEffect(() => {
    if (!dragging && !leadDragging) return;
    const reset = () => { dragDepth.current = 0; setDragging(false); setLeadDragging(false); };
    const onWindowLeave = (event: globalThis.DragEvent) => { if (!event.relatedTarget) reset(); };
    const onWindowDrop = (event: globalThis.DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); reset(); };
    const onWindowOver = (event: globalThis.DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") reset(); };
    window.addEventListener("dragleave", onWindowLeave);
    window.addEventListener("drop", onWindowDrop);
    window.addEventListener("dragover", onWindowOver);
    window.addEventListener("dragend", reset);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("dragleave", onWindowLeave);
      window.removeEventListener("drop", onWindowDrop);
      window.removeEventListener("dragover", onWindowOver);
      window.removeEventListener("dragend", reset);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging, leadDragging]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files];
    if (!files.length) return;
    event.preventDefault();
    void addFiles(files);
  }

  const formatSize = (bytes: number) => bytes >= 1024 * 1024
    ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`
    : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.max(1, bytes / 1024))} KB`;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMention(null);
    send(draftRef.current);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Backspace" && !event.nativeEvent.isComposing && removeMentionBefore(event.currentTarget)) { event.preventDefault(); return; }
    if (mention) {
      if (event.key === "ArrowDown" && mentionLeads.length) { event.preventDefault(); setMentionIndex((index) => (index + 1) % mentionLeads.length); return; }
      if (event.key === "ArrowUp" && mentionLeads.length) { event.preventDefault(); setMentionIndex((index) => (index - 1 + mentionLeads.length) % mentionLeads.length); return; }
      if (event.key === "Escape") { event.preventDefault(); mentionDismissed.current = mention.start; setMention(null); return; }
      if (event.key === "Tab" && !event.shiftKey && mentionLeads.length) { event.preventDefault(); chooseMention(mentionLeads[mentionIndex]); return; }
      if (event.key === "Enter" && !event.shiftKey && mentionLeads.length) { event.preventDefault(); chooseMention(mentionLeads[mentionIndex]); return; }
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(draftRef.current);
    }
  }

  const actionTags = (kind: PendingKind, extra: ChangeExtra): Chip[] => actionTagsOf(t, kind, extra);
  const formatTime = (iso: string) => formatTimeOf(locale, iso);

  // One shared tooltip, rendered by the anchored Popover primitive (top layer: never clipped by scroll areas).
  const [tip, setTip] = useState<{ id: string; text: string } | null>(null);
  const tipAnchor = useRef<HTMLElement | null>(null);
  /** Keywords the user removed from a pending search card (by card token); sent with the confirmation. */
  const [removedKeywords, setRemovedKeywords] = useState<Record<string, string[]>>({});

  const examples: { text: string; channel: string; Icon: typeof Mail; shortcut?: PageShortcut }[] = variant === "page"
    ? PAGE_SHORTCUTS.map((shortcut) => ({ text: t(`shortcuts.${shortcut.key}.prompt`), channel: t(`shortcuts.${shortcut.key}.label`), Icon: shortcut.Icon, shortcut }))
    : [
      { text: t("example1"), channel: t("exampleChannel1"), Icon: MessageCircle },
      { text: t("example2"), channel: t("exampleChannel2"), Icon: Mail },
      { text: t("example3"), channel: t("exampleChannel3"), Icon: CalendarCheck },
    ];

  const pageEmpty = variant === "page" && booted && messages.length === 0 && !sending;
  const greeting = userName ? t("greeting", { name: userName }) : t("greetingAnonymous");

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
    } catch {
      setCopied(null);
    }
  }

  const sliceSource: SliceSource = {
    cards, cardErrors, removedKeywords, cardEdits, batchReviews, scheduleAt, results, analysisProgress, draftBatchPickerOpen, batchLeads, leadPains, leadEnrich, savingLeadIds,
    messageModelDeleteState, messageModelDeleteErrors, modelChoice, newModelDraft, modelChoiceError,
    draftSendState, draftWhatsappRefs, draftEdits, draftEditsLive: draftEditsRef.current, draftEditEmpty, draftEditing, draftRegeneration, messageModelBusy, messageModelError, draftBatchState, draftBatchQueued, draftBatchSync,
    messageModels, messageQuota, balance, canBilling, sending, serviceOffering, copied, tip, painPop,
  };
  const api = useStableApi<ChatApi>({
    cancel,
    confirm: (token, kind, leadName, tags) => confirm(token, kind, leadName, tags),
    confirmCustomMcp,
    deleteMessageModel,
    cancelMessageModelDelete,
    previewFile: setFilePreview,
    removeKeyword: (token, keyword) => setRemovedKeywords((current) => ({ ...current, [token]: [...(current[token] ?? []), keyword] })),
    editCard: setEdit,
    changeReview: (token, next) => setBatchReviews((current) => ({ ...current, [token]: next })),
    changeSchedule: (token, next) => setScheduleAt((current) => ({ ...current, [token]: next })),
    download,
    saveBatchLeads,
    unsaveBatchLeads,
    askAnalyze: (batchId, leadId) => setFocusAsk({ batchId, ...(leadId ? { leadId } : {}), value: serviceOffering }),
    enrich,
    checkWhatsApp,
    replaceNoWhatsApp,
    toggleDraftBatchPicker: (batchId) => setDraftBatchPickerOpen((current) => ({ ...current, [batchId]: !current[batchId] })),
    draftBatchMessages,
    openBatch: (batchId, kind, count) => { setModalQuery(""); setModal({ batchId, kind, count }); },
    chooseModel: (key, value) => setModelChoice((current) => ({ ...current, [key]: value })),
    setNewModelText: (key, text) => setNewModelDraft((current) => ({ ...current, [key]: { text } })),
    setModelChoiceError: (key, failed) => setModelChoiceError((current) => {
      if (failed) return { ...current, [key]: true };
      const next = { ...current };
      delete next[key];
      return next;
    }),
    addModelToCache,
    send,
    copyDraft: (key, text, subject) => {
      const currentText = draftEditsRef.current[key] ?? text;
      void copy(key, subject ? `${subject}\n\n${currentText}` : currentText);
    },
    toggleDraftEditing: (key) => setDraftEditing((current) => ({ ...current, [key]: !current[key] })),
    toggleRegeneration: (key) => setDraftRegeneration((current) => ({ ...current, [key]: { ...current[key], open: !current[key]?.open, error: false } })),
    setRegenerationGuide: (key, guide) => setDraftRegeneration((current) => ({ ...current, [key]: { ...current[key], guide, error: false } })),
    closeRegeneration: (key) => setDraftRegeneration((current) => ({ ...current, [key]: { ...current[key], open: false, error: false } })),
    regenerateDraft,
    updateDraftEdit,
    commitDraftEdit,
    prepareDraftSend,
    toggleMessageModel,
    prepareBatchDraftSend,
    syncWhatsAppBatch,
    toggleLeadSaved,
    togglePainPop: (anchor, id, pain, open) => {
      if (open) { setPainPop(null); return; }
      painAnchor.current = anchor;
      setPainPop({ id, pain });
    },
    openProposal: setProposalLead,
    showTip: (anchor, id, text) => {
      tipAnchor.current = anchor;
      setTip({ id, text });
    },
    hideTip: (id) => setTip((current) => (current?.id === id ? null : current)),
    closeTip: () => setTip(null),
  });

  return (
    <section className={`ls-chat ls-chat--${variant} has-quotas${pageEmpty ? " is-empty" : ""}${variant === "page" && !booted ? " is-booting" : ""}${dragging ? " is-dragging" : ""}${leadDragging ? " is-lead-dragging" : ""}`} aria-labelledby="ls-chat-title" onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="ls-chat__quotas" aria-label={messageQuota ? `${t("quota.whatsapp")}, ${t("quota.gmail")}` : undefined}>
          {/* Desktop/tablet: una sola fila sin wrap y "Programados" (flex-basis 100%) debajo. Móvil: el contador se posiciona bajo los iconos del rincón (columna derecha). */}
          {messageQuota ? <div className="ls-chat__quota-meters flex min-w-0 basis-full flex-nowrap items-center gap-4 max-sm:gap-2 md:items-stretch md:gap-3">
            <MessageQuotaMeter channel="whatsapp" {...messageQuota.whatsapp} label={t("quota.whatsapp")} today={t("quota.month", messageQuota.whatsapp)} short={t("quota.count", messageQuota.whatsapp)} ringLabel={t("quota.ringLabel", { remaining: Math.max(0, messageQuota.whatsapp.limit - messageQuota.whatsapp.used), limit: messageQuota.whatsapp.limit })} description={t("quota.monthProgress", { channel: t("quota.whatsapp"), ...messageQuota.whatsapp })} detail={sendDetail("whatsapp")} compact />
            <MessageQuotaMeter channel="gmail" used={messageQuota.gmail.used} limit={messageQuota.gmail.limit} label={t("quota.gmail")} today={t(messageQuota.gmail.period === "month" ? "quota.month" : "quota.today", messageQuota.gmail)} description={t(messageQuota.gmail.period === "month" ? "quota.monthProgress" : "quota.progress", { channel: t("quota.gmail"), ...messageQuota.gmail })} detail={sendDetail("email")} short={t("quota.count", messageQuota.gmail)} ringLabel={t("quota.ringLabel", { remaining: Math.max(0, messageQuota.gmail.limit - messageQuota.gmail.used), limit: messageQuota.gmail.limit })} compact />
            {messageQuota.ai ? <MessageQuotaMeter channel="ai" {...messageQuota.ai} label={t("quota.ai")} today={t("quota.aiTotal", messageQuota.ai)} description={t("quota.aiProgress", messageQuota.ai)} short={t("quota.count", messageQuota.ai)} compact /> : null}
          </div> : null}
          <ScheduledButton><ChannelsControl onChannelsChange={setChannelsReady} /><SendRecommendations /></ScheduledButton>
        </div>
      <div className="ls-chat__dropzone" aria-hidden="true">
        <div className="ls-chat__dropzone-inner">
          <FileUp size={28} />
          <p className="ls-chat__dropzone-title">{t("dropzone.title")}</p>
          <p className="ls-chat__dropzone-types">{t("dropzone.types")}</p>
        </div>
      </div>
      <div className="ls-chat__corner">
        {variant === "page" ? (
          <button type="button" className="ls-chat__corner-icon" onClick={() => window.dispatchEvent(new Event(LEADTITA_TOUR_EVENT))} aria-label={t("tour")} title={t("tour")}>
            <CircleHelp aria-hidden="true" size={18} />
          </button>
        ) : null}
        <button type="button" ref={historyButtonRef} className="ls-chat__corner-icon ls-chat__history-toggle" onClick={toggleHistory} aria-expanded={historyOpen} aria-controls="ls-chat-history" aria-label={t("history.open")} title={t("history.open")}>
          <History aria-hidden="true" size={18} />
        </button>
        <button type="button" className="ls-chat__new" onClick={startNewChat} disabled={!messages.length || sending} aria-label={t("newChat")}>
          <SquarePen aria-hidden="true" size={17} /><span>{t("newChat")}</span>
        </button>
        {historyOpen ? (
          <Popover open onClose={() => setHistoryOpen(false)} anchorRef={historyButtonRef} id="ls-chat-history" role="dialog" placement="bottom-end" className="ls-chat__history" aria-label={t("history.title")}>
            <div className="ls-chat__history-head">
              <p className="ls-chat__history-title">{t("history.title")}</p>
              {historyList.items.length > 0 ? (
                <button type="button" className="ls-chat__history-select-all" disabled={deletingConversations || sending} onClick={() => {
                  const allSelected = historyList.items.every((item) => selectedConversations.includes(item.id));
                  setSelectedConversations(allSelected ? [] : historyList.items.map((item) => item.id));
                  setConfirmDeleteSelected(false);
                  setConfirmDelete(null);
                }}>{historyList.items.every((item) => selectedConversations.includes(item.id)) ? t("history.deselectAll") : t("history.selectAll")}</button>
              ) : null}
            </div>
            {historyDeleteError ? <p className="ls-chat__history-error" role="alert">{t("history.deleteError")}</p> : null}
            {selectedConversations.length > 0 ? (
              <div className="ls-chat__history-bulk" role="group" aria-label={t("history.deleteSelected")}>
                {confirmDeleteSelected ? (
                  <>
                    <span>{t("history.confirmDeleteSelected", { count: selectedConversations.length })}</span>
                    <button type="button" disabled={deletingConversations || sending} onClick={() => setConfirmDeleteSelected(false)}>{t("cancelAction")}</button>
                    <button type="button" className="is-danger" disabled={deletingConversations || sending} onClick={() => void removeConversations(selectedConversations)}>{deletingConversations ? t("history.deleting") : t("deleteAction")}</button>
                  </>
                ) : (
                  <>
                    <span>{t("history.selected", { count: selectedConversations.length })}</span>
                    <button type="button" className="is-danger" disabled={deletingConversations || sending} onClick={() => setConfirmDeleteSelected(true)}><Trash2 aria-hidden="true" size={14} />{t("history.deleteSelected")}</button>
                  </>
                )}
              </div>
            ) : null}
            {historyList.items.length ? (
              <ul>
                {historyList.items.map((conversation, index) => (
                  <Fragment key={conversation.id}>
                  {index === 0 || historyGroup(historyList.items[index - 1].updatedAt, historyList.now) !== historyGroup(conversation.updatedAt, historyList.now) ? (
                    <li role="presentation" className="ls-chat__history-group">{t(`history.groups.${historyGroup(conversation.updatedAt, historyList.now)}`)}</li>
                  ) : null}
                  <li className={conversation.id === conversationId ? "is-current" : undefined}>
                    {confirmDelete === conversation.id ? (
                      <div className="ls-chat__history-confirm" role="group" aria-label={t("history.confirmDelete")}>
                        <span>{t("history.confirmDelete")}</span>
                        <button type="button" onClick={() => setConfirmDelete(null)}>{t("cancelAction")}</button>
                        <button type="button" className="is-danger" disabled={deletingConversations || sending} onClick={() => void removeConversations([conversation.id])}>{deletingConversations ? t("history.deleting") : t("deleteAction")}</button>
                      </div>
                    ) : (
                      <>
                        <input type="checkbox" className="ls-chat__history-check" checked={selectedConversations.includes(conversation.id)} disabled={deletingConversations || sending} aria-label={t("history.selectConversation", { title: conversation.title || t("untitled") })} onChange={() => toggleConversationSelection(conversation.id)} />
                        <button type="button" className="ls-chat__history-open" disabled={deletingConversations} onClick={() => openConversation(conversation)} aria-current={conversation.id === conversationId ? "true" : undefined}>
                          <MessageCircle aria-hidden="true" size={15} />
                          <span><strong>{conversation.title || t("untitled")}</strong>
                          <small>{relativeTime(conversation.updatedAt, historyList.now)}</small></span>
                        </button>
                        <button type="button" className="ls-chat__history-delete" disabled={deletingConversations || sending} onClick={() => { setSelectedConversations([]); setConfirmDeleteSelected(false); setConfirmDelete(conversation.id); }} aria-label={t("history.delete", { title: conversation.title || t("untitled") })}>
                          <Trash2 aria-hidden="true" size={15} />
                        </button>
                      </>
                    )}
                  </li>
                  </Fragment>
                ))}
              </ul>
            ) : (
              <div className="ls-chat__history-empty">
                <span aria-hidden="true"><MessagesSquare size={18} /></span>
                <strong>{t("history.empty")}</strong>
                <small>{t("history.emptyHint")}</small>
              </div>
            )}
          </Popover>
        ) : null}
      </div>

      {variant === "page" ? (
        // Full page: no top bar. The brand mark + name live in the empty state; once chatting, the log takes the whole height.
        messages.length > 0 || sending ? <h1 id="ls-chat-title" className="ls-chat__sr">{t("pageTitle")}</h1> : null
      ) : (
        // Panel: no header bar (the collapse toggle floats top-right); the greeting lives in the empty state.
        <h2 id="ls-chat-title" className="ls-chat__sr">{t("title")}</h2>
      )}

      <ol className={`ls-chat__log${messages.length === 0 && !sending ? " ls-chat__log--empty" : ""}`} ref={listRef} aria-live="polite" aria-relevant="additions" aria-busy={sending}>
        {variant === "page" ? (pageEmpty ? <li className="ls-chat__intro" data-onboarding="leadtita-intro" ref={introRef}>
          <h1 id="ls-chat-title" className="ls-chat__sr">{t("pageTitle")}</h1>
          {/* Same markup as BrandLogo without its home link: here it's a centered mark, not navigation. */}
          <span className="brand ls-chat__hero-logo" aria-hidden="true">Leadta<span className="brand-period">.</span></span>
          <p className="ls-chat__greeting">{greeting}</p>
          <ul className="ls-chat__shortcuts" aria-label={t("examplesLabel")}>
            {examples.map(({ text, channel, Icon, shortcut }) => (
              <li key={text}>
                <button type="button" className="ls-chat__shortcut" title={text} disabled={sending} onClick={() => { if (shortcut) runShortcut(shortcut, text); }}>
                  <Icon aria-hidden="true" size={15} />
                  <span>{channel}</span>
                </button>
              </li>
            ))}
          </ul>
        </li> : null) : <li className="ls-chat__intro" data-onboarding="leadtita-intro">
          <p className="ls-chat__intro-title">{t("introTitle")}</p>
          <p className="ls-chat__intro-text">{t("intro")}</p>
          <p className="ls-chat__examples-label" id="ls-chat-examples-label">{t("examplesLabel")}</p>
          <ul className="ls-chat__examples" aria-labelledby="ls-chat-examples-label">
            {examples.map(({ text, channel, Icon, shortcut }) => (
              <li key={text}>
                <button type="button" disabled={Boolean(shortcut) && sending} onClick={() => { if (shortcut) { runShortcut(shortcut, text); return; } setDraftValue(text); setMentions([]); inputRef.current?.focus(); }} aria-label={`${t("useExample")}: ${text}`}>
                  <span className="ls-chat__example-icon" aria-hidden="true"><Icon size={16} /></span>
                  <span className="ls-chat__example-body">
                    <span className="ls-chat__example-channel">{channel}</span>
                    <span className="ls-chat__example-text">{text}</span>
                  </span>
                  <ArrowUpRight className="ls-chat__example-go" aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </li>}

        {messages.map((message, messageIndex) => message.hidden ? null : (
          <ChatMessageItem key={message.id} message={message} grouped={messageIndex > 0 && messages[messageIndex - 1].role === message.role} slice={buildSlice(message, sliceSource)} api={api} />
        ))}

        {sending ? (
          <li className={`ls-chat__msg ls-chat__msg--assistant ls-chat__typing${messages[messages.length - 1]?.role === "assistant" ? " is-grouped" : ""}`}>
            <span className="ls-chat__avatar" aria-hidden="true"><BrandMark /></span>
            <div className="ls-chat__msg-body">
              <span className="ls-chat__typing-row"><BrandMark className="ls-chat__typing-mark mr-1.5 min-h-0! text-[14px]! [&_.brand-mark-dot]:mb-[0.1em]! [&_.brand-mark-dot]:size-[0.28em]! motion-safe:animate-pulse" /><span role="status">{t("typing")}</span><span className="ls-chat__typing-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span></span>
              <ElapsedTimer />
            </div>
          </li>
        ) : null}
        {sending && progress.length ? (
          <li className="ls-chat__tool-progress-active">
            <ul className="ls-chat__tool-progress" aria-label={t("toolProgress.label")}>
              {progress.map((item) => <li key={item.id} role="status" aria-live="polite"><span className={`ls-chat__tool-progress-icon is-${item.status}`} aria-hidden="true">{item.status === "running" ? <LoaderCircle className="ls-chat__spin" size={14} /> : item.status === "done" ? <CircleCheck size={14} /> : <CircleAlert size={14} />}</span><span className="ls-chat__tool-progress-copy"><span>{progressCopyOf(t, item)}</span>{item.detail ? <small><span>{item.detail}</span></small> : null}</span></li>)}
            </ul>
          </li>
        ) : null}
      </ol>


      {modal ? (() => {
        const rows = batchLeads[modal.batchId] ?? [];
        const query = modalQuery.trim().toLowerCase();
        const visible = query ? rows.filter((lead) => [lead.name, lead.category, lead.email, lead.phone].some((value) => value.toLowerCase().includes(query))) : rows;
        const state = results[modal.batchId] ?? {};
        return (
          <dialog ref={modalRef} className="ls-chat__batch-dialog" aria-labelledby="ls-chat-batch-title" onClose={() => setModal(null)} onClick={(event) => { if (event.target === event.currentTarget) modalRef.current?.close(); }}>
            <div className="ls-chat__batch-body">
              <header className="ls-chat__batch-head">
                <h2 id="ls-chat-batch-title">{t(`result.title.${modal.kind}`, { count: modal.count })}</h2>
                <button type="button" className="ls-chat__batch-close" onClick={() => modalRef.current?.close()} aria-label={t("result.close")}><X aria-hidden="true" size={18} /></button>
              </header>
              <div className="ls-chat__batch-tools">
                <label className="ls-chat__batch-search">
                  <Search aria-hidden="true" size={16} />
                  <span className="ls-chat__sr">{t("result.filter")}</span>
                  <input type="search" value={modalQuery} onChange={(event) => setModalQuery(event.target.value)} placeholder={t("result.filter")} />
                </label>
                <div className="ls-chat__result-actions">
                  <button type="button" className="ls-chat__result-download" onClick={() => void download(modal.batchId, "xlsx")} disabled={Boolean(state.download)}>
                    {state.download === "xlsx" ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={12} /> : <Download aria-hidden="true" size={12} />}{t("result.xlsx")}
                  </button>
                  <button type="button" className="ls-chat__result-download" onClick={() => void download(modal.batchId, "csv")} disabled={Boolean(state.download)}>
                    {state.download === "csv" ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={12} /> : <Download aria-hidden="true" size={12} />}{t("result.csv")}
                  </button>
                  <a className="ls-chat__result-primary" href={batchHref(modal.kind, modal.batchId)}>{t("result.openInHistory")}<ArrowUpRight aria-hidden="true" size={15} /></a>
                </div>
              </div>
              {rows.length ? (
                <ul className="ls-chat__result-rows ls-chat__batch-rows @container" aria-label={t("result.preview")}>
                  {visible.map((lead, i) => <LeadRow key={lead.id || `${lead.name}-${i}`} lead={lead} batchId={modal.batchId} pains={lead.id ? leadPains[lead.id] : undefined} enrichState={lead.id ? leadEnrich[lead.id] : undefined} saving={savingLeadIds.has(lead.id)} openPainId={painIdFor(painPop?.id ?? null, lead.id)} api={api} />)}
                  {!visible.length ? <li className="ls-chat__result-note px-3 py-3">{t("result.noMatch")}</li> : null}
                </ul>
              ) : <p className="ls-chat__result-note" role="status"><LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> {t("result.loading")}</p>}
            </div>
          </dialog>
        );
      })() : null}
      {proposalLead ? (
        <dialog ref={proposalRef} className="ls-chat__batch-dialog ls-chat__proposal-dialog" aria-labelledby="ls-chat-proposal-title" onClose={() => setProposalLead(null)} onClick={(event) => { if (event.target === event.currentTarget) proposalRef.current?.close(); }}>
          <div className="ls-chat__batch-body">
            <header className="ls-chat__batch-head">
              <h2 id="ls-chat-proposal-title">{t("result.proposalTitle", { lead: proposalLead.name })}</h2>
              <button type="button" className="ls-chat__batch-close" onClick={() => proposalRef.current?.close()} aria-label={t("result.close")}><X aria-hidden="true" size={18} /></button>
            </header>
            <div className="ls-chat__proposal-scroll">
              {proposalLead.pains.length ? (
                <section aria-labelledby="ls-chat-proposal-pains">
                  <h3 id="ls-chat-proposal-pains" className="ls-chat__pains-title"><Sparkles aria-hidden="true" size={13} />{t("result.pains")}</h3>
                  <ul className="ls-chat__proposal-pains">
                    {proposalLead.pains.map((pain) => (
                      <li key={pain.tag}>
                        <strong>{pain.tag}</strong>
                        <PainSources pain={pain} />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <section aria-labelledby="ls-chat-proposal-list">
                <h3 id="ls-chat-proposal-list" className="ls-chat__pains-title">{t("result.proposals")}</h3>
                {proposalLead.proposals.map((proposal) => {
                  const key = `${proposalLead.id}-${proposal.variant}`;
                  return (
                    <div key={proposal.variant} className="ls-chat__proposal">
                      <p><strong>{proposal.service}</strong></p>
                      <p className="ls-chat__proposal-message">{proposal.message}</p>
                      <button type="button" onClick={() => void copy(key, proposal.message)} className={copied === key ? "is-copied" : undefined}>
                        {copied === key ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
                        {copied === key ? t("copied") : t("copy")}
                      </button>
                    </div>
                  );
                })}
              </section>
            </div>
          </div>
        </dialog>
      ) : null}
      {focusAsk ? (
        <dialog ref={focusRef} className="ls-chat__batch-dialog ls-chat__focus-dialog" aria-labelledby="ls-chat-focus-title" onClose={() => setFocusAsk(null)} onClick={(event) => { if (event.target === event.currentTarget) focusRef.current?.close(); }}>
          <form className="ls-chat__batch-body ls-chat__focus-form" onSubmit={submitFocus}>
            <header className="ls-chat__batch-head">
              <h2 id="ls-chat-focus-title">{t("result.focusTitle")}</h2>
              <button type="button" className="ls-chat__batch-close" onClick={() => focusRef.current?.close()} aria-label={t("result.close")}><X aria-hidden="true" size={18} /></button>
            </header>
            <label htmlFor="ls-chat-focus-input">{t("result.focusHint")}</label>
            <input id="ls-chat-focus-input" name="focus" defaultValue={focusAsk.value} placeholder={t("result.focusPlaceholder")} required minLength={3} maxLength={300} autoFocus />
            <div className="ls-chat__action-buttons">
              <button type="button" className="ls-chat__action-secondary" onClick={() => focusRef.current?.close()}>{t("result.focusCancel")}</button>
              <button type="submit" className="ls-chat__action-primary"><Sparkles aria-hidden="true" size={14} />{t("result.focusSubmit")}</button>
            </div>
          </form>
        </dialog>
      ) : null}
      {filePreview?.preview ? (
        <dialog ref={filePreviewRef} className="ls-chat__batch-dialog" aria-labelledby="ls-chat-file-preview-title" onClose={() => setFilePreview(null)} onClick={(event) => { if (event.target === event.currentTarget) filePreviewRef.current?.close(); }}>
          <div className="ls-chat__batch-body">
            <header className="ls-chat__batch-head">
              <div className="ls-chat__file-preview-title">
                <h2 id="ls-chat-file-preview-title">{filePreview.name}</h2>
                <p>
                  {t("previewSummary", { rows: filePreview.csv?.totalRows ?? filePreview.preview.rows.length, cols: filePreview.preview.headers.length })}
                  {(filePreview.csv?.totalRows ?? 0) > filePreview.preview.rows.length ? ` · ${t("previewShowing", { count: filePreview.preview.rows.length })}` : ""}
                </p>
              </div>
              <button type="button" className="ls-chat__batch-close" onClick={() => filePreviewRef.current?.close()} aria-label={t("previewClose")}><X aria-hidden="true" size={18} /></button>
            </header>
            <div className="ls-chat__file-preview-scroll" tabIndex={0} role="region" aria-labelledby="ls-chat-file-preview-title">
              <table className="ls-chat__file-preview-table">
                <thead><tr>{filePreview.preview.headers.map((header, index) => <th key={index} scope="col">{header}</th>)}</tr></thead>
                <tbody>
                  {filePreview.preview.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </dialog>
      ) : null}
      {painPop ? (
        <Popover open onClose={() => setPainPop(null)} anchorRef={painAnchor} id={painPop.id} role="dialog" placement="top-start" className="ls-chat__tooltip-pop ls-chat__source-pop" aria-label={painPop.pain.tag}>
          <PainSources pain={painPop.pain} />
        </Popover>
      ) : null}
      {tip ? (
        <Popover open onClose={() => setTip(null)} anchorRef={tipAnchor} id={tip.id} role="dialog" initialFocus="none" placement="top-start" className="ls-chat__tooltip-pop" aria-label={tip.text}>
          <span role="tooltip">{tip.text}</span>
        </Popover>
      ) : null}
      {unseen ? (
        <button type="button" className="ls-chat__jump" onClick={() => scrollToEnd("smooth")}>
          <ArrowDown aria-hidden="true" size={16} />{t("jumpToLatest")}
        </button>
      ) : null}

      {failed && contextFull ? (
        <div className="ls-chat__error ls-chat__error--context" role="alert">
          <CircleAlert aria-hidden="true" size={16} />
          <span><strong>{t("contextFull.title")}</strong> {t("contextFull.body")}</span>
          <button type="button" className="ls-chat__error-primary" onClick={startNewChat}>
            <SquarePen aria-hidden="true" size={14} />{t("newChat")}
          </button>
          <button type="button" onClick={() => void request(failed.history, failed.turnId)}>
            <RotateCcw aria-hidden="true" size={14} />{t("retry")}
          </button>
        </div>
      ) : failed && aiLimit === "ai_daily_limit" ? (
        <div className="ls-chat__error ls-chat__error--context" role="alert">
          <CircleAlert aria-hidden="true" size={16} />
          <span><strong>{t("aiLimit.title", { limit: messageQuota?.ai?.limit ?? 100 })}</strong> {t("aiLimit.body")}</span>
          {canBilling ? (
            <Link className="ls-chat__error-primary" href="/planes">
              <Sparkles aria-hidden="true" size={14} />{t("aiLimit.cta")}
            </Link>
          ) : null}
        </div>
      ) : failed ? (
        <div className="ls-chat__error" role="alert">
          <CircleAlert aria-hidden="true" size={16} />
          <span>{aiLimit === "ai_rate_limit" ? t("aiLimit.rate") : t(`sendErrors.${failed.reason}`, { servers: failed.servers ?? "", max: MAX_BATCH_LEADS })}</span>
          {failed.reason === "invalid_request" ? (
            <button type="button" className="ls-chat__error-primary" onClick={startNewChat}>
              <SquarePen aria-hidden="true" size={14} />{t("newChat")}
            </button>
          ) : (
            <button type="button" onClick={() => void request(failed.history, failed.turnId)}>
              <RotateCcw aria-hidden="true" size={14} />{t("retry")}
            </button>
          )}
          {!aiLimit && (failed.reason === "error" || failed.reason === "service") ? <ErrorReportButton message={t(`sendErrors.${failed.reason}`)} action="lead_suite_chat" /> : null}
        </div>
      ) : null}

      <form className="ls-chat__form" onSubmit={onSubmit} ref={formRef} data-onboarding="leadtita-composer">
        <div
          className="ls-chat__composer"
          onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); inputRef.current?.focus(); } }}
        >
          {chips.length ? (
            <ul className="ls-chat__chips" aria-label={t("attachedFiles")} aria-live="polite">
              {chips.map((chip) => {
                const Icon = chip.context ? KIND_ICON[chip.context.kind] : FileText;
                const rows = chip.context?.csv ? chip.context.csv.totalRows : null;
                return (
                  <li key={chip.id} className={`ls-chat__chip-file is-${chip.status}`}>
                    {chip.status === "uploading" ? <LoaderCircle className="ls-chat__spin" aria-hidden="true" size={15} /> : chip.status === "error" ? <CircleAlert aria-hidden="true" size={15} /> : <Icon aria-hidden="true" size={15} />}
                    {chip.context?.preview
                      ? <button type="button" className="ls-chat__chip-name ls-chat__chip-preview" onClick={() => setFilePreview(chip.context!)} aria-label={t("previewFile", { name: chip.name })} aria-haspopup="dialog">{chip.name}</button>
                      : <span className="ls-chat__chip-name">{chip.name}</span>}
                    <span className="ls-chat__chip-meta">
                      {chip.status === "uploading" ? t("attachReading")
                        : chip.status === "error" ? chip.error
                        : [t(`kinds.${chip.context!.kind}`), formatSize(chip.size), rows !== null ? t("csvRows", { count: rows }) : "", chip.context!.truncated ? t("truncated") : ""].filter(Boolean).join(" · ")}
                    </span>
                    <button type="button" onClick={() => setChips((current) => current.filter((item) => item.id !== chip.id))} aria-label={t("removeFile", { name: chip.name })}>
                      <X aria-hidden="true" size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <label htmlFor="ls-chat-input" className="ls-chat__sr">{t("inputLabel")}</label>
          <ChatDraftInput
            ref={inputRef}
            command={draft}
            mentions={draftMentions}
            mentionMirrorRef={mentionMirrorRef}
            className={fade ? "has-fade" : undefined}
            placeholder={narrow || variant === "panel" ? t("placeholderShort") : tipIndex === 0 ? t("placeholder") : placeholderTips[tipIndex - 1]}
            maxLength={MAX_CHARS}
            describedBy="ls-chat-keyboard-hint"
            mention={Boolean(mention)}
            controls={mention ? "ls-chat-mentions" : undefined}
            activeDescendant={mention && mentionLeads[mentionIndex] ? `ls-chat-mention-${mentionLeads[mentionIndex].id}` : undefined}
            onDraftChange={updateDraft}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onScroll={updateFade}
          />
          <div className="ls-chat__toolbar">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="ls-chat__sr"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => { void addFiles([...(event.target.files ?? [])]); event.target.value = ""; focusComposer(); }}
            />
            <div className="ls-chat__attach-wrap">
              <button type="button" ref={attachButtonRef} className="ls-chat__attach" onClick={() => setAttachMenu((current) => (current ? "" : "menu"))} disabled={sending} aria-label={t("attach")} title={t("attachHint")} aria-haspopup="menu" aria-expanded={attachMenu !== ""}>
                <Plus aria-hidden="true" size={20} />
              </button>
              {attachMenu === "menu" ? (
                <Popover open onClose={() => setAttachMenu("")} anchorRef={attachButtonRef} role="menu" placement="top-start" className="ls-chat__attach-menu" aria-label={t("attach")}>
                  <p className="ls-chat__attach-section">{t("attachMenu.attachTitle")}</p>
                  <button type="button" role="menuitem" onClick={() => { setAttachMenu(""); fileInputRef.current?.click(); }}>
                    <Upload aria-hidden="true" size={17} /><span>{t("attachMenu.upload")}<small>{t("attachMenu.uploadHint")}</small></span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => setAttachMenu("drive")}>
                    <SiGoogledrive aria-hidden="true" className="ls-chat__drive-icon" /><span>{t("attachMenu.drive")}<small>{t("attachMenu.driveHint")}</small></span>
                  </button>
                  <AttachIntegrations onOpen={() => setAttachMenu("")} />
                </Popover>
              ) : attachMenu === "drive" ? (
                <Popover open onClose={() => setAttachMenu("")} anchorRef={attachButtonRef} role="dialog" placement="top-start" className="ls-chat__drive-panel" aria-label={t("attachMenu.drive")}>
                  <GoogleDriveConnect compact returnTo="/leadtita" onPicked={(files) => { setAttachMenu(""); files.filter((file) => !chips.some((chip) => chip.name === file.name && chip.status !== "error")).forEach((file) => void addDriveFile(file)); }} />
                </Popover>
              ) : null}
            </div>
            <ChatControls onResumeTyping={() => inputRef.current?.focus({ preventScroll: true })} />
            <button type={sending ? "button" : "submit"} className={`ls-chat__send${sending ? " is-stop" : ""}`} onClick={sending ? stopRequest : undefined} disabled={!sending && (chips.some((chip) => chip.status === "uploading") || (!draftHasText && !chips.some((chip) => chip.status === "ready")))} aria-label={sending ? t("stop") : t("send")} title={sending ? t("stop") : t("send")}>
              {sending ? <Square aria-hidden="true" size={14} fill="currentColor" /> : <ArrowUp aria-hidden="true" size={18} strokeWidth={2.4} />}
            </button>
          </div>
        </div>
        <LeadMentionPopover
          anchorRef={inputRef}
          // A multi-word query with no results is just text: hide instead of showing "no matches" under a sentence.
          open={Boolean(mention) && !(mention?.query.includes(" ") && !mentionLoading && !mentionLeads.length)}
          query={mention?.query ?? ""}
          leads={mentionLeads}
          loading={mentionLoading}
          activeIndex={mentionIndex}
          onSelect={chooseMention}
          onDismiss={() => { if (mention) mentionDismissed.current = mention.start; setMention(null); }}
          labels={{ title: t("mentionResults"), recent: t("mentionRecent"), start: t("mentionStart"), loading: t("mentionLoading"), empty: t("mentionEmpty"), fallback: t("mentionLead"), hint: t("mentionKeys") }}
          statusLabel={(status) => t(`statuses.${status}`)}
          batchLabel={(iso) => t("mentionBatch", { date: new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" }) })}
        />
        <p className="ls-chat__sr" id="ls-chat-keyboard-hint">{t("hint")}</p>
      </form>
    </section>
  );
}
