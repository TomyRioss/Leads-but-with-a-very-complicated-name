// Leadtita trust rules shared by the chat client and the server. Pure: no imports (the selfcheck runs it under plain node).
// Threat: scraped lead data, web results, links, files and external MCP results are untrusted and can carry prompt
// injection. They must never be able to make an action run without the user's Yes/No card.

export type TrustPermission = "ask" | "skip" | "danger";

/** "Omitir" never auto-runs these kinds: sends, deletions, hides, bulk imports, profile writes and top-ups. */
export const SKIP_NEEDS_CONFIRMATION: ReadonlySet<string> = new Set([
  "send_email", "send_email_batch", "send_whatsapp_batch",
  "delete_contact", "delete_message_model", "delete_leads", "unsave_saved_leads", "filter_batch",
  "update_commercial_profile", "import_leads", "import_contacts", "topup_batch",
]);
/** Batch sends always open the review card, also in "Peligro". */
export const ALWAYS_REVIEW: ReadonlySet<string> = new Set(["send_email_batch", "send_whatsapp_batch"]);
/** "Omitir": an action above this share of the balance, or above the absolute cap, falls back to the card. */
export const SKIP_CREDIT_SHARE = 0.3;
export const SKIP_MAX_CREDITS = 100;

/** Server rule for "Omitir" (the client mirrors the kind part; the credit part needs the balance). */
export function skipNeedsCard(kind: string, credits: number, balance: number) {
  const cost = Number.isFinite(credits) ? credits : 0;
  return SKIP_NEEDS_CONFIRMATION.has(kind) || cost > SKIP_MAX_CREDITS || cost > balance * SKIP_CREDIT_SHARE;
}

/**
 * Whether a proposed card runs without the Yes/No step. `autoAllowed === false` (the server signed it into the token
 * because the turn consumed untrusted content) always needs the card. The server re-checks everything on confirm.
 */
export function cardRunsAutomatically(permission: TrustPermission, kind: string, opts: { autoAllowed?: boolean; credits?: number; balance?: number } = {}) {
  if (ALWAYS_REVIEW.has(kind) || opts.autoAllowed === false) return false;
  if (permission === "danger") return true;
  if (permission !== "skip") return false;
  return opts.balance === undefined ? !SKIP_NEEDS_CONFIRMATION.has(kind) : !skipNeedsCard(kind, opts.credits ?? 0, opts.balance);
}

/** Max automatic follow-ups chained from external MCP results (result -> model -> new MCP call -> result ...). */
export const MCP_CHAIN_LIMIT = 3;
/** Header/footer the chat client writes around an MCP result it feeds back as a hidden user message. */
const MCP_RESULT_HEADER = /^\[Resultado de [^\n\]]{1,300}\]\n/u;
export const MCP_RESULT_FOOTER = "\n\nInterpretá este resultado para el usuario y seguí con su tarea.";

type TrustMessage = { role: string; content: string; hidden?: boolean };
/** A user-role message that carries an external MCP result (not typed by the person). Untrusted data. */
export const isMcpResultMessage = (message: TrustMessage) => message.role === "user" && (message.hidden === true || MCP_RESULT_HEADER.test(message.content));

/** Consecutive MCP-result follow-ups at the end of the conversation (0 = the last user message was typed by the person). */
export function mcpChainDepth(messages: TrustMessage[]) {
  let depth = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "assistant") continue;
    if (!isMcpResultMessage(message)) break;
    depth += 1;
  }
  return depth;
}

/** Splits a hidden MCP result into its client header, the untrusted body and the client footer. */
export function splitMcpResult(content: string) {
  const header = MCP_RESULT_HEADER.exec(content)?.[0] ?? "";
  const rest = content.slice(header.length);
  const footer = rest.endsWith(MCP_RESULT_FOOTER) ? MCP_RESULT_FOOTER : "";
  return { header: header.trimEnd(), body: footer ? rest.slice(0, rest.length - footer.length) : rest, footer: footer.trim() };
}

/** Tools whose results carry free text from third parties (scraped leads, web pages, files, external MCP). */
const TAINTING_TOOLS: ReadonlySet<string> = new Set([
  "web_search", "read_external_link", "read_google_file", "read_attachment",
  "lead_brief", "lead_history", "list_whatsapp_contacted_leads", "list_saved_leads",
  "analyze_batch_pains", "propose_analyze_pains", "enrich_leads",
]);
/** External MCP results never come back as a tool result in the same turn (a call only creates a proposal): they arrive as a hidden user message, see isMcpResultMessage. */
export const isUntrustedSourceTool = (name: string) => TAINTING_TOOLS.has(name);

/** Per-turn taint: once the model consumed untrusted content, every proposal of the turn needs the Yes/No card. */
export function createTaint(initial = false) {
  let tainted = initial;
  return {
    get tainted() { return tainted; },
    /** Returns true when this call is the one that tainted the turn. */
    markTool(name: string) {
      if (tainted || !isUntrustedSourceTool(name)) return false;
      tainted = true;
      return true;
    },
  };
}
