import "server-only";
import { createHash } from "node:crypto";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import { MAX_MCP_RESULT_CHARS, truncateWithMarker } from "@/lib/leadtita-limits";
import type { McpFunctionTool } from "@/lib/server/mcp/leadtita-client";
import type { BusinessScope } from "@/lib/business-scope";
import { getCustomMcpCredentials, loadCustomMcpDiscovery, RECORD_ID, type CustomMcpConnection, type CustomMcpCredentials } from "@/lib/server/mcp/custom-connections";
import { openCustomMcp, type CustomMcpTool } from "@/lib/server/mcp/custom-transport";
import { customMcpToolCacheKey, getCachedCustomMcpTools, invalidateCustomMcpToolCache, setCachedCustomMcpTools } from "@/lib/server/mcp/custom-tool-cache";
import { pocketBaseFetch, PocketBaseRequestError } from "@/lib/server/pocketbase";

const PROPOSALS = "/api/collections/custom_mcp_tool_proposals/records";
const CLAIMS = "/api/collections/custom_mcp_tool_claims/records";
const CHAT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONNECTIONS = 10;
const MAX_TOOLS = 20;
/** Each server gets its own deadline: a slow one is skipped, the others still contribute. */
const SERVER_TIMEOUT_MS = 3_000;
/** Whole discovery (account/plan lookups included). Whatever finished by then is used. */
const MAX_DISCOVERY_MS = 8_000;
const MAX_TOOL_DESCRIPTION_CHARS = 500;
/** JSON bytes of all remote tool definitions sent to the model in one turn. */
const MAX_TOOLS_BUDGET_BYTES = 40_000;
const MAX_SCHEMA_DEPTH = 24;
const PROPOSAL_TTL_MS = 10 * 60_000;
const MAX_ARGUMENT_BYTES = 10_000;
const quote = (value: string) => JSON.stringify(value);

export type CustomMcpProposalAction = {
  type: "custom_mcp_proposal";
  proposalId: string;
  serverName: string;
  operation: string;
  arguments: Record<string, unknown>;
  /** Any tool not annotated readOnlyHint, or credential-like arguments: "Omitir" still asks. */
  sensitive: boolean;
};

type ProposalRow = {
  id: string;
  user: string;
  conversation_id: string;
  business?: string;
  connection: string;
  operation: string;
  arguments: Record<string, unknown>;
  expires_at: string;
  /** Server-decided at creation: only then may the client confirm with `auto`. Missing (old rows) = false. */
  auto_allowed?: boolean;
};

// ponytail: key-name heuristic on the JSON; remote annotations can lie, this is the fallback.
const SENSITIVE_KEY = /"[^"]*(password|passwd|secret|token|api_?key|card|cvv|iban|cbu)[^"]*"\s*:/i;

function cleanLabel(value: string, max = 80): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || "MCP";
}

const coded = (message: string, code: string) => Object.assign(new Error(message), { code });

// ponytail: untrusted remote text is cut down before it reaches the model; every call still needs user confirmation.
const NAME_MAP_KEYWORDS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);
const SCHEMA_KEYWORDS = new Set(["items", "additionalItems", "additionalProperties", "unevaluatedItems", "unevaluatedProperties", "contains", "propertyNames", "not", "if", "then", "else"]);
const SCHEMA_LIST_KEYWORDS = new Set(["allOf", "anyOf", "oneOf", "prefixItems", "items"]);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));

/** Removes every nested "description" (and "$id", which could alias another tool's schema) from a JSON Schema. Property NAMES stay intact. */
function pruneSchema(node: unknown, depth = 0): unknown {
  if (!isRecord(node)) return node;
  if (depth >= MAX_SCHEMA_DEPTH) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "description" || key === "$id") continue;
    if (NAME_MAP_KEYWORDS.has(key) && isRecord(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, pruneSchema(child, depth + 1)]));
    } else if (SCHEMA_LIST_KEYWORDS.has(key) && Array.isArray(value)) {
      out[key] = value.map((child) => pruneSchema(child, depth + 1));
    } else if (SCHEMA_KEYWORDS.has(key)) {
      out[key] = pruneSchema(value, depth + 1);
    } else out[key] = value;
  }
  return out;
}

function toolSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return schema.type === "object" ? schema : { type: "object", properties: {} };
}

/** A remote tool ready for the model: schema pruned and proven compilable. */
type DiscoveredTool = { operation: string; description?: string; parameters: Record<string, unknown>; destructive: boolean; readOnly: boolean };

/** Prunes and compiles each schema on its own: one invalid tool is dropped, the rest of the server survives. */
function prepareRemoteTools(tools: CustomMcpTool[]): DiscoveredTool[] {
  const validator = new AjvJsonSchemaValidator(); // per call: no shared Ajv cache that grows with every remote schema
  const prepared: DiscoveredTool[] = [];
  for (const tool of tools) {
    try {
      const parameters = pruneSchema(toolSchema(tool.inputSchema)) as Record<string, unknown>;
      validator.getValidator(parameters as never);
      prepared.push({
        operation: tool.name,
        ...(tool.description ? { description: cleanLabel(tool.description, MAX_TOOL_DESCRIPTION_CHARS) } : {}),
        parameters,
        destructive: tool.destructive === true,
        readOnly: tool.readOnly === true,
      });
    } catch { /* invalid schema: this tool only */ }
  }
  return prepared;
}

type Candidate = { connection: CustomMcpConnection; credentials: CustomMcpCredentials };

/** Tools of one server: cached listing, or a fresh one under its own deadline. null = unavailable. */
async function discoverServer(candidate: Candidate, parent: AbortSignal): Promise<DiscoveredTool[] | null> {
  const { connection, credentials } = candidate;
  const key = customMcpToolCacheKey(credentials.url, credentials.token);
  const cached = getCachedCustomMcpTools<DiscoveredTool[]>(connection.id, key);
  if (cached !== undefined) return cached;
  const controller = new AbortController();
  const relay = () => controller.abort(parent.reason);
  parent.addEventListener("abort", relay, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Custom MCP server timed out.")), SERVER_TIMEOUT_MS);
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason ?? new Error("Aborted")), { once: true });
    });
    aborted.catch(() => undefined);
    const work = (async () => {
      const opened = await openCustomMcp(credentials, { signal: controller.signal });
      try { return prepareRemoteTools(opened.tools); }
      finally { await opened.close().catch(() => undefined); }
    })();
    work.catch(() => undefined); // the race below reports the outcome
    const tools = await Promise.race([work, aborted]);
    setCachedCustomMcpTools(connection.id, key, tools);
    return tools;
  } catch {
    // The user cancelling the turn is not the server's fault: do not remember it as a failure.
    if (!parent.aborted) setCachedCustomMcpTools(connection.id, key, null);
    return null;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", relay);
  }
}

export type CustomMcpListedTool = { operation: string; description?: string; readOnly: boolean };

/**
 * Read-only listing of one connection's remote tools for display (marketplace detail). Same cache and per-server deadline as the chat discovery;
 * nothing is executed. `restricted` = tools hidden because a business member may only use read-only ones. null = the server is unavailable.
 * `fresh` drops the cached entry first (explicit retry); the route rate-limits that.
 */
export async function listCustomMcpServerTools(connection: CustomMcpConnection, credentials: CustomMcpCredentials, signal: AbortSignal, fresh = false): Promise<{ tools: CustomMcpListedTool[]; restricted: boolean } | null> {
  if (!RECORD_ID.test(connection.id)) return null;
  if (fresh) invalidateCustomMcpToolCache(connection.id);
  const found = await discoverServer({ connection, credentials }, signal);
  if (!found) return null;
  const visible = found.filter((tool) => !credentials.readOnlyOnly || tool.readOnly);
  return {
    tools: visible.map((tool) => ({ operation: cleanLabel(tool.operation, 128), ...(tool.description ? { description: tool.description } : {}), readOnly: tool.readOnly })),
    restricted: visible.length < found.length,
  };
}

export type CustomMcpDiscoveredOperation = {
  connection: CustomMcpConnection;
  operation: string;
  /** annotations.readOnlyHint === true. The only kind a seller can use on a business connection. */
  readOnly: boolean;
  /** !readOnly: missing annotations count as sensitive (MCP spec: assume the worst). "Omitir" still asks for these. */
  sensitive: boolean;
  /** Deprecated alias of sensitive, so callers that still pass it keep asking for confirmation. */
  destructive: boolean;
};

/** Lists remote tools in a short, isolated phase. A slow or broken server does not break the normal chat tools or the other servers. */
export async function discoverCustomMcpChatTools(actorId: string, businessId: string, signal?: AbortSignal): Promise<{
  tools: McpFunctionTool[];
  byFunctionName: Map<string, CustomMcpDiscoveredOperation>;
}> {
  const byFunctionName = new Map<string, CustomMcpDiscoveredOperation>();
  if (!RECORD_ID.test(actorId) || signal?.aborted) return { tools: [], byFunctionName };
  const controller = new AbortController();
  const relay = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relay, { once: true });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    deadline = setTimeout(() => { controller.abort(new Error("Custom MCP discovery timed out.")); resolve(); }, MAX_DISCOVERY_MS);
  });
  let candidates: Candidate[] = [];
  const results: Array<DiscoveredTool[] | null> = [];
  try {
    const work = (async () => {
      const loaded = (await loadCustomMcpDiscovery(actorId, businessId)).filter((item) => RECORD_ID.test(item.connection.id)).slice(0, MAX_CONNECTIONS);
      candidates = loaded;
      // Every server in parallel with its own deadline. Results fill in as they finish, so a late server never discards the rest.
      await Promise.allSettled(loaded.map(async (candidate, index) => { results[index] = await discoverServer(candidate, controller.signal); }));
    })();
    work.catch(() => undefined);
    await Promise.race([work, timeout]);
    controller.abort(); // stops anything still pending after the global deadline

    // Round-robin between servers so one server with many tools cannot take every slot, inside the size budget.
    const lists = candidates.map((candidate, index) => (results[index] ?? []).filter((tool) => !candidate.credentials.readOnlyOnly || tool.readOnly));
    const tools: McpFunctionTool[] = [];
    let budget = MAX_TOOLS_BUDGET_BYTES;
    for (let round = 0; tools.length < MAX_TOOLS; round++) {
      let any = false;
      for (let serverIndex = 0; serverIndex < lists.length && tools.length < MAX_TOOLS; serverIndex++) {
        const tool = lists[serverIndex][round];
        if (!tool) continue;
        any = true;
        const connection = candidates[serverIndex].connection;
        const displayOperation = cleanLabel(tool.operation, 128);
        const safeName = displayOperation.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 25) || "tool";
        const suffix = createHash("sha256").update(`${connection.id}\0${tool.operation}`).digest("hex").slice(0, 8);
        const functionName = `mcp_${connection.id}_${safeName}_${suffix}`;
        const definition = {
          name: functionName,
          description: `Propose ${displayOperation} on connected MCP server ${cleanLabel(connection.name)}. The user must review and confirm.${tool.description ? ` Tool description: ${tool.description}` : ""}`,
          parameters: tool.parameters,
        };
        const size = Buffer.byteLength(JSON.stringify(definition), "utf8");
        if (size > budget) continue;
        budget -= size;
        const sensitive = !tool.readOnly;
        byFunctionName.set(functionName, { connection, operation: tool.operation, readOnly: tool.readOnly, sensitive, destructive: sensitive });
        // optional: if the in-process MCP cannot compile this schema, only this tool is dropped.
        tools.push({ type: "function", function: definition, optional: true });
      }
      if (!any) break;
    }
    return { tools, byFunctionName };
  } catch {
    return { tools: [], byFunctionName: new Map() };
  } finally {
    if (deadline) clearTimeout(deadline);
    signal?.removeEventListener("abort", relay);
  }
}

/** Persists the exact server-selected operation and arguments before displaying a consent card. */
export async function createCustomMcpProposal(input: {
  actorId: string;
  conversationId: string;
  businessId: string;
  connection: CustomMcpConnection;
  operation: string;
  args: Record<string, unknown>;
  /** From discovery: the tool is not read-only. */
  sensitive?: boolean;
  /** Deprecated alias of sensitive. */
  destructive?: boolean;
  /**
   * Decides `auto_allowed`, persisted with the row (the confirm route enforces it, the client flag is not trusted).
   * true only if the turn is clean (no untrusted content consumed) and the permission allows running it unasked:
   * "danger" runs any tool, "skip" only read-only tools without credential-like arguments, "ask" never. Omitted = false.
   */
  auto?: { permission: "ask" | "skip" | "danger"; tainted: boolean; readOnly: boolean };
}): Promise<CustomMcpProposalAction> {
  if (!RECORD_ID.test(input.actorId) || !RECORD_ID.test(input.connection.id) || !CHAT_ID.test(input.conversationId) || input.businessId && !RECORD_ID.test(input.businessId)) throw new Error("Invalid custom MCP proposal scope.");
  const json = JSON.stringify(input.args);
  if (Buffer.byteLength(json, "utf8") > MAX_ARGUMENT_BYTES) throw new Error("Custom MCP tool arguments are too large.");
  const sensitive = input.sensitive === true || input.destructive === true || SENSITIVE_KEY.test(json);
  const auto = input.auto;
  const autoAllowed = Boolean(auto && !auto.tainted && (auto.permission === "danger" || (auto.permission === "skip" && auto.readOnly && !sensitive)));
  const expiresAt = Date.now() + PROPOSAL_TTL_MS;
  const row = await pocketBaseFetch<ProposalRow>(PROPOSALS, {
    method: "POST",
    body: JSON.stringify({
      user: input.actorId,
      conversation_id: input.conversationId,
      ...(input.businessId ? { business: input.businessId } : {}),
      connection: input.connection.id,
      operation: input.operation.slice(0, 128),
      arguments: input.args,
      auto_allowed: autoAllowed,
      expires_at: new Date(expiresAt).toISOString(),
    }),
  });
  return {
    type: "custom_mcp_proposal",
    proposalId: row.id,
    serverName: cleanLabel(input.connection.name),
    operation: cleanLabel(input.operation, 128),
    arguments: input.args,
    sensitive,
  };
}

/** The turn got tainted after these proposals were saved: they can no longer be auto-confirmed. Throws on failure (fail closed). */
export async function revokeCustomMcpAutoAllowed(proposalIds: string[]): Promise<void> {
  const ids = [...new Set(proposalIds)].filter((id) => RECORD_ID.test(id));
  await Promise.all(ids.map((id) => pocketBaseFetch(`${PROPOSALS}/${id}`, { method: "PATCH", body: JSON.stringify({ auto_allowed: false }) })));
}

/**
 * Claims an expiring proposal through a PocketBase unique index. Duplicate POSTs cannot run a tool twice.
 * Errors carry `code`: invalid, not_found, expired, needs_confirmation, disconnected, forbidden, already_used, unknown_outcome, response_too_large (the tool ran; its output exceeded the response cap).
 * `auto` = the client is running it without the person's click: refused with needs_confirmation (claim untouched, manual confirm still works)
 * unless the proposal was saved with auto_allowed.
 * A failure BEFORE the remote call releases the claim (the user can confirm again). A failure after the call started
 * keeps it and reports unknown_outcome: the remote operation may have been applied, so it is never retried automatically.
 * `scope` reuses the scope the route already resolved.
 */
export async function confirmCustomMcpProposal(input: { actorId: string; conversationId: string; businessId: string; proposalId: string; scope?: BusinessScope; auto?: boolean }, signal?: AbortSignal): Promise<{ text: string; isError: boolean }> {
  if (!RECORD_ID.test(input.actorId) || !CHAT_ID.test(input.conversationId) || input.businessId && !RECORD_ID.test(input.businessId) || !RECORD_ID.test(input.proposalId)) throw coded("Invalid MCP proposal.", "invalid");
  const businessFilter = input.businessId ? `business = ${quote(input.businessId)}` : 'business = ""';
  const params = new URLSearchParams({
    filter: `user = ${quote(input.actorId)} && conversation_id = ${quote(input.conversationId)} && ${businessFilter} && id = ${quote(input.proposalId)}`,
    perPage: "1", skipTotal: "1", fields: "id,user,conversation_id,business,connection,operation,arguments,expires_at,auto_allowed",
  });
  const proposal = (await pocketBaseFetch<{ items: ProposalRow[] }>(`${PROPOSALS}?${params}`)).items[0];
  if (!proposal || proposal.user !== input.actorId || proposal.conversation_id !== input.conversationId || (proposal.business ?? "") !== input.businessId) throw coded("MCP proposal is unavailable.", "not_found");
  if (Date.parse(proposal.expires_at.replace(" ", "T")) <= Date.now()) throw coded("MCP proposal expired.", "expired");
  if (input.auto === true && proposal.auto_allowed !== true) throw coded("This MCP operation needs the person's confirmation.", "needs_confirmation");

  // Credentials are read once, right before the claim. The service enforces current account/business plan and active membership.
  const credentials = await getCustomMcpCredentials(input.actorId, proposal.connection, input.businessId, input.scope);
  if (!credentials) throw coded("MCP server is disconnected or no longer available.", "disconnected");
  let claimId = "";
  try {
    const claim = await pocketBaseFetch<{ id?: string }>(CLAIMS, { method: "POST", body: JSON.stringify({ proposal: proposal.id, user: input.actorId }) });
    claimId = typeof claim?.id === "string" ? claim.id : "";
  } catch (error) {
    if (error instanceof PocketBaseRequestError && error.status === 400) throw coded("MCP proposal was already used.", "already_used");
    throw error;
  }
  const releaseClaim = async () => {
    if (claimId) await pocketBaseFetch(`${CLAIMS}/${claimId}`, { method: "DELETE" }).catch(() => undefined);
  };

  let opened: Awaited<ReturnType<typeof openCustomMcp>> | undefined;
  let callStarted = false;
  let raw: unknown;
  try {
    opened = await openCustomMcp(credentials, { signal });
    const tool = opened.tools.find((item) => item.name === proposal.operation);
    if (!tool) throw coded("The remote tool is no longer available.", "disconnected");
    if (credentials.readOnlyOnly && !tool.readOnly) throw coded("Only read-only tools are available for this member.", "forbidden");
    callStarted = true;
    raw = await opened.callTool(proposal.operation, proposal.arguments);
  } catch (error) {
    if (!callStarted) { await releaseClaim(); throw error; }
    // The server answered, but past the response cap: the tool ran, its output could not be brought back. Not an unknown outcome.
    if (error && typeof error === "object" && (error as { code?: unknown }).code === "response_too_large") throw coded("The MCP tool ran, but its response was too large to bring back.", "response_too_large");
    throw coded("The MCP call did not finish and may have been applied.", "unknown_outcome");
  } finally { await opened?.close().catch(() => undefined); }

  const record = isRecord(raw) ? raw : {};
  const content = Array.isArray(record.content) ? record.content : [];
  const secret = credentials.token;
  const result = content.filter((item): item is { type: "text"; text: string } => Boolean(item && typeof item === "object" && (item as Record<string, unknown>).type === "text" && typeof (item as Record<string, unknown>).text === "string"))
    .map((item) => item.text
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/\b(authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*([:=])\s*[^\s,;]+/gi, "$1$2 [redacted]")
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
      .replace(secret ? new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g") : /(?!) /g, "[redacted]"))
    .join("\n").trim();
  // Text returned to the chat after a confirmed call: over the cap it ends with a marker that tells the model the output is incomplete.
  const text = truncateWithMarker(result, MAX_MCP_RESULT_CHARS);
  return { text: text || (record.isError === true ? "The MCP server reported an error." : "The MCP tool completed without a text result."), isError: record.isError === true };
}
