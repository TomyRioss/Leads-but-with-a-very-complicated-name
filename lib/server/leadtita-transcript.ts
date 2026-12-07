import { MAX_CHAT_TURN_ACTIONS } from "@/lib/leadtita-limits";
import { driveRedactionFlags } from "@/lib/server/owner-drive-redaction";

// Transcript of a stored Leadtita conversation, safe to show to someone who is not its author (platform owner, business owner/admin).
// Attachment contents (file text, CSV rows, Drive files) and conversation `extra` are never returned: only attachment metadata
// (name, kind, row count, source). Signed card tokens are dropped too. Google API Limited Use: an assistant reply produced from
// Google Drive content (a `drive_file` read in that turn, or the reply right after a user message with a Drive attachment) is withheld.

export const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Plain string capped at `max` characters ("" for non-strings). */
export const clip = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

export type GeneratedMessage = { channel: "whatsapp" | "email"; subject: string; text: string };
export type GeneratedGroup = { leadName: string; messages: GeneratedMessage[] };

/** `message_suggestions` actions of a chat turn result, normalized (the result json is model output: never trusted). */
export function generatedGroups(result: unknown, textMax: number): GeneratedGroup[] {
  const actions = asObject(result).actions;
  if (!Array.isArray(actions)) return [];
  return actions.slice(0, MAX_CHAT_TURN_ACTIONS).map(asObject).filter((action) => action.type === "message_suggestions").map((action) => ({
    leadName: clip(action.leadName, 255),
    messages: (Array.isArray(action.messages) ? action.messages : []).slice(0, 10).map(asObject).map((message) => ({
      channel: message.channel === "email" ? "email" as const : "whatsapp" as const,
      subject: clip(message.subject, 300),
      text: clip(message.text, textMax),
    })),
  }));
}

export type TranscriptAttachment = { name: string; kind: string; rows: number | null; source: "drive" | "upload" };
export type TranscriptMessage = {
  role: "user" | "assistant";
  content: string;
  redacted?: "drive";
  at: number | null;
  attachments: TranscriptAttachment[];
  tools: string[];
  generated: GeneratedGroup[];
};

const MAX_CONTENT = 20_000;
const ATTACHMENT_KINDS = new Set(["image", "pdf", "text", "csv"]);
const rowCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);

/** Metadata only: the name, kind and row count are copied field by field, so text/csv/preview never leave the server. */
function attachmentMeta(value: unknown): TranscriptAttachment | null {
  const item = asObject(value);
  const name = clip(item.name, 200);
  if (!name) return null;
  const kind = typeof item.kind === "string" && ATTACHMENT_KINDS.has(item.kind) ? item.kind : "text";
  // Drive files go through driveToContext, which stores size 0; device uploads keep their byte size.
  return { name, kind, rows: rowCount(asObject(item.csv).totalRows), source: item.size === 0 ? "drive" : "upload" };
}

function toMessage(raw: unknown, redact: boolean): TranscriptMessage {
  const message = asObject(raw);
  const actions = (Array.isArray(message.actions) ? message.actions : []).slice(0, MAX_CHAT_TURN_ACTIONS).map(asObject);
  const driveFiles = actions.filter((action) => action.type === "drive_file").map((action) => {
    const name = clip(action.name, 200);
    return name ? { name, kind: action.kind === "csv" ? "csv" : "text", rows: rowCount(action.rows), source: "drive" as const } : null;
  });
  const role = message.role === "user" ? "user" : "assistant";
  return {
    role,
    content: redact ? "" : clip(message.content, MAX_CONTENT),
    ...(redact ? { redacted: "drive" as const } : {}),
    at: typeof message.at === "number" && Number.isFinite(message.at) ? message.at : null,
    attachments: [...(Array.isArray(message.attachments) ? message.attachments.slice(0, 20).map(attachmentMeta) : []), ...driveFiles]
      .filter((item): item is TranscriptAttachment => item !== null),
    tools: [...new Set(actions.map((action) => clip(action.type === "pending_change" ? asObject(action.change).kind : action.type, 40)).filter(Boolean))],
    // Generated suggestions are assistant output too: withheld together with the content.
    generated: redact ? [] : generatedGroups({ actions }, 5000),
  };
}

/** Whole transcript. Redaction flags are computed over the full list (they depend on the previous message). */
export function toTranscript(raw: unknown[]): TranscriptMessage[] {
  const flags = driveRedactionFlags(raw);
  return raw.map((item, index) => toMessage(item, flags[index]));
}
