/** Code sent to the client when the AI provider rejects OUR key or account (spending limit, no credit, bad key). */
export const AI_UNAVAILABLE_CODE = "ai_unavailable";

/** 401 bad key, 402 no credit, 403 key spending limit: retrying cannot fix them and the user is not at fault. */
const REJECTED_STATUSES = new Set([401, 402, 403]);

export class AiProviderUnavailableError extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    super(`OpenRouter responded ${status}: ${detail}`);
    this.name = "AiProviderUnavailableError";
    this.status = status;
  }
}

export function isAiProviderUnavailable(error: unknown): error is AiProviderUnavailableError {
  return error instanceof AiProviderUnavailableError;
}

/** Provider message without the surrounding JSON; never includes request headers, so the API key cannot leak. */
function providerMessage(body: string) {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } };
    if (typeof parsed?.error?.message === "string") return parsed.error.message;
  } catch { /* not JSON: use the raw text */ }
  return body;
}

/**
 * Error for a non-OK OpenRouter response. A rejected key/credit logs one clear server-side line and becomes an
 * AiProviderUnavailableError; any other status keeps the plain `OpenRouter responded <status>: <detail>` error.
 */
export function openRouterError(status: number, body: string, feature: string, maxDetail = 220) {
  if (!REJECTED_STATUSES.has(status)) return new Error(`OpenRouter responded ${status}: ${body.slice(0, maxDetail)}`);
  const message = providerMessage(body).slice(0, 300);
  console.error("AI provider unavailable: key limit or credit exhausted", { provider: "openrouter", status, feature, message });
  return new AiProviderUnavailableError(status, message.slice(0, maxDetail));
}

/** Throws the right error for a non-OK OpenRouter response (reads its body). */
export async function throwOpenRouterError(response: Response, feature: string, maxDetail = 220): Promise<never> {
  throw openRouterError(response.status, await response.text().catch(() => ""), feature, maxDetail);
}

// OpenRouter/provider wording when the prompt exceeds the model's context window.
const CONTEXT_ERROR = /context (?:length|window)|maximum context|too many tokens|prompt is too long|reduce the length/i;

/** Error code sent to the client for a chat turn that threw something other than a typed error. */
export function chatFailureCode(error: unknown, aborted: boolean) {
  const detail = error instanceof Error ? error.message : String(error);
  if (isAiProviderUnavailable(error)) return AI_UNAVAILABLE_CODE;
  if (CONTEXT_ERROR.test(detail) || detail === "context_full") return "context_full";
  return aborted ? "aborted" : "chat_failed";
}
