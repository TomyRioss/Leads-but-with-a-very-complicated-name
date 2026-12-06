import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest, type RequestOptions } from "node:https";
import type { Readable } from "node:stream";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

/** The server URL or the address it resolves to is not acceptable. Routes map this type to a 400, never match on messages. */
export class CustomMcpUrlError extends Error {
  constructor(message: string) { super(message); this.name = "CustomMcpUrlError"; }
}

/** The remote response exceeded MAX_RESPONSE_BYTES. Stable `code` for callers; never match on the message. */
export class CustomMcpResponseTooLargeError extends Error {
  readonly code = "response_too_large";
  constructor() { super("MCP response is too large."); this.name = "CustomMcpResponseTooLargeError"; }
}

const MAX_URL_LENGTH = 2_048;
const MAX_REQUEST_BYTES = 1_048_576;
/** Hard cap for one remote response (JSON or SSE). Read as a stream with backpressure; anything above it is rejected, never buffered. */
export const MAX_RESPONSE_BYTES = 16_777_216;
const MAX_TOOLS = 100;
const MAX_TOOL_SCHEMA_BYTES = 65_536;
const MAX_DESCRIPTION_CHARS = 500;
const REQUEST_TIMEOUT_MS = 15_000;
/** tools/call can run a real operation on the remote side: wait longer for its response headers. */
const TOOL_CALL_REQUEST_TIMEOUT_MS = 45_000;
const DNS_TIMEOUT_MS = 5_000;
const TOTAL_TIMEOUT_MS = 45_000;
/** Whole tools/call: a 16 MiB response from a slow server needs minutes. Also passed to the SDK request, whose own default is 60 s. */
export const TOOL_CALL_TOTAL_TIMEOUT_MS = 180_000;
const SESSION_CLOSE_TIMEOUT_MS = 2_000;
/** Headers kept when a redirect leaves the origin: nothing session- or vendor-specific travels to a third party. */
const CROSS_ORIGIN_HEADERS = new Set(["accept", "content-type", "content-length", "user-agent"]);
const STREAM_IDLE_TIMEOUT_MS = 30_000;

function assertGlobalIPv4(address: string): void {
  const n = address.split(".").map(Number);
  if (n.length !== 4 || n.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) throw new CustomMcpUrlError("Invalid MCP server address.");
  const [a, b, c] = n;
  const denied = a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) || a === 255;
  if (denied) throw new CustomMcpUrlError("MCP server must resolve only to public IP addresses.");
}

function ipv6Words(address: string): number[] {
  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) throw new CustomMcpUrlError("Invalid MCP server address.");
  const parse = (part: string) => part ? part.split(":").map((word) => {
    if (!/^[0-9a-f]{1,4}$/.test(word)) throw new CustomMcpUrlError("Invalid MCP server address.");
    return Number.parseInt(word, 16);
  }) : [];
  const left = parse(halves[0]);
  const right = parse(halves[1] ?? "");
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (zeros < 0 || (halves.length === 1 && left.length !== 8)) throw new CustomMcpUrlError("Invalid MCP server address.");
  return [...left, ...Array(zeros).fill(0), ...right];
}

function assertGlobalAddress(address: string): number {
  const family = isIP(address);
  if (family === 4) assertGlobalIPv4(address);
  else if (family === 6) {
    const words = ipv6Words(address);
    const mapped = words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff;
    if (mapped) {
      const v4 = `${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
      assertGlobalIPv4(v4);
      throw new CustomMcpUrlError("IPv4-mapped MCP server addresses are not allowed.");
    }
    // Global unicast only. Exclude IANA special-purpose 2001::/23,
    // documentation, and 6to4 (which can encapsulate private IPv4).
    const globalUnicast = (words[0] & 0xe000) === 0x2000;
    const special2001 = words[0] === 0x2001 && words[1] <= 0x01ff;
    const documentation = words[0] === 0x2001 && words[1] === 0x0db8;
    const sixToFour = words[0] === 0x2002;
    if (!globalUnicast || special2001 || documentation || sixToFour) throw new CustomMcpUrlError("MCP server must resolve only to public IP addresses.");
  } else throw new CustomMcpUrlError("Invalid MCP server address.");
  return family;
}

export function normalizeCustomMcpUrl(input: string): string {
  if (typeof input !== "string" || input.length === 0 || input.length > MAX_URL_LENGTH) throw new CustomMcpUrlError("Invalid MCP server URL.");
  let url: URL;
  try { url = new URL(input); } catch { throw new CustomMcpUrlError("Invalid MCP server URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new CustomMcpUrlError("MCP server URL must use HTTPS and must not contain credentials or a fragment.");
  const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  if (isIP(host)) assertGlobalAddress(host);
  return url.toString();
}

/** DNS-checks a browser redirect target before OAuth returns it to a user. */
export async function validatePublicMcpUrl(input: string): Promise<string> {
  const normalized = normalizeCustomMcpUrl(input);
  const hostname = new URL(normalized).hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) { assertGlobalAddress(hostname); return normalized; }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("MCP DNS lookup timed out.")), DNS_TIMEOUT_MS);
    });
    const addresses = await Promise.race([lookup(hostname, { all: true, verbatim: true }), timedOut]);
    if (addresses.length === 0) throw new CustomMcpUrlError("MCP server has no public DNS address.");
    for (const record of addresses) assertGlobalAddress(record.address);
    return normalized;
  } finally { if (timeout) clearTimeout(timeout); }
}

async function readBounded(body: ReadableStream<Uint8Array> | null, limit: number, signal: AbortSignal): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
      let onAbort: (() => void) | undefined;
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      let result: ReadableStreamReadResult<Uint8Array>;
      try { result = await Promise.race([reader.read(), aborted]); }
      finally { if (onAbort) signal.removeEventListener("abort", onAbort); }
      const { done, value } = result;
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("MCP request body is too large.");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}

/**
 * Wraps a Node response in a web stream that never holds more than one chunk in memory (pauses the socket while the consumer is slow)
 * and errors with CustomMcpResponseTooLargeError past `limit`. The idle timer only runs while waiting for the remote, not while paused.
 */
export function boundedIncomingStream(res: Readable, options: { limit?: number; idleMs?: number; onDone?: () => void; onOversize?: (error: CustomMcpResponseTooLargeError) => void } = {}): ReadableStream<Uint8Array> {
  const limit = options.limit ?? MAX_RESPONSE_BYTES;
  const idleMs = options.idleMs ?? STREAM_IDLE_TIMEOUT_MS;
  let total = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const stopIdle = () => { if (idleTimer) clearTimeout(idleTimer); idleTimer = undefined; };
  const resetIdle = () => {
    stopIdle();
    idleTimer = setTimeout(() => res.destroy(new Error("MCP response stream timed out.")), idleMs);
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      resetIdle();
      res.on("data", (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > limit) {
          stopIdle();
          const error = new CustomMcpResponseTooLargeError();
          options.onOversize?.(error);
          res.destroy(error);
          return;
        }
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 1) <= 0) { stopIdle(); res.pause(); } else resetIdle();
      });
      res.on("end", () => { stopIdle(); options.onDone?.(); controller.close(); });
      res.on("error", (error) => { stopIdle(); options.onDone?.(); controller.error(error); });
    },
    pull() { if (res.isPaused()) { res.resume(); resetIdle(); } },
    cancel(reason) { stopIdle(); options.onDone?.(); res.destroy(reason instanceof Error ? reason : undefined); },
  });
}

function makePinnedLookup(address: string, family: number): NonNullable<RequestOptions["lookup"]> {
  return ((_hostname: string, options: { all?: boolean } | number | undefined, callback: ((error: NodeJS.ErrnoException | null, address: string, family: number) => void) | ((error: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)) => {
    if (typeof options === "object" && options?.all) (callback as (error: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(null, [{ address, family }]);
    else (callback as (error: NodeJS.ErrnoException | null, address: string, family: number) => void)(null, address, family);
  }) as NonNullable<RequestOptions["lookup"]>;
}

/** Fetch adapter for the MCP SDK. Every request independently validates and pins DNS to the socket. */
const MAX_REDIRECTS = 5;

async function safeMcpFetchHop(request: Request, onOversize?: (error: CustomMcpResponseTooLargeError) => void): Promise<Response> {
  const controller = new AbortController();
  const relayAbort = () => controller.abort(request.signal.reason ?? new DOMException("Aborted", "AbortError"));
  request.signal.addEventListener("abort", relayAbort, { once: true });
  if (request.signal.aborted) relayAbort();
  const operationSignal = controller.signal;
  let totalTimer = setTimeout(() => controller.abort(new Error("MCP request timed out.")), TOTAL_TIMEOUT_MS);
  const cleanup = () => { clearTimeout(totalTimer); request.signal.removeEventListener("abort", relayAbort); };
  const fail = (error: unknown): never => { cleanup(); throw error; };
  // Node's https.request never follows redirects. 3xx responses are returned as-is;
  // safeMcpFetch re-validates (HTTPS, public DNS, pinned socket) every hop.
  const method = request.method.toUpperCase();
  if (!(["GET", "POST", "DELETE"] as const).includes(method as "GET" | "POST" | "DELETE")) return fail(new Error("Unsupported MCP HTTP method."));
  let normalized: string;
  try { normalized = normalizeCustomMcpUrl(request.url); } catch (error) { return fail(error); }
  const url = new URL(normalized);
  const hostname = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  let addresses: Array<{ address: string; family: number }>;
  if (isIP(hostname)) {
    try { addresses = [{ address: hostname, family: assertGlobalAddress(hostname) }]; }
    catch (error) { return fail(error); }
  }
  else {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(operationSignal.reason ?? new DOMException("Aborted", "AbortError"));
      operationSignal.addEventListener("abort", onAbort, { once: true });
    });
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("MCP DNS lookup timed out.")), DNS_TIMEOUT_MS);
    });
    try { addresses = await Promise.race([lookup(hostname, { all: true, verbatim: true }), aborted, timedOut]); }
    catch (error) { return fail(error); }
    finally { if (timeout) clearTimeout(timeout); if (onAbort) operationSignal.removeEventListener("abort", onAbort); }
  }
  if (addresses.length === 0) return fail(new CustomMcpUrlError("MCP server has no public DNS address."));
  try { for (const record of addresses) assertGlobalAddress(record.address); }
  catch (error) { return fail(error); }
  const pinned = addresses[0];
  let body: Buffer;
  try { body = await readBounded(request.body, MAX_REQUEST_BYTES, operationSignal); }
  catch (error) { return fail(error); }
  if (operationSignal.aborted) return fail(operationSignal.reason ?? new DOMException("Aborted", "AbortError"));
  // SDK serializes compact JSON, so this is an exact match for a tools/call request.
  const isToolCall = method === "POST" && body.includes('"method":"tools/call"');
  if (isToolCall) {
    clearTimeout(totalTimer);
    totalTimer = setTimeout(() => controller.abort(new Error("MCP request timed out.")), TOOL_CALL_TOTAL_TIMEOUT_MS);
  }
  const headersTimeoutMs = isToolCall ? TOOL_CALL_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS;

  return await new Promise<Response>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishReject = (error: unknown) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); cleanup(); reject(error); };
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => { headers[key] = value; });
    const reqOptions = {
      protocol: "https:", hostname, servername: isIP(hostname) ? undefined : hostname,
      port: Number(url.port || 443), path: `${url.pathname}${url.search}`, method, headers,
      lookup: makePinnedLookup(pinned.address, pinned.family),
      family: pinned.family,
      autoSelectFamily: false,
      agent: false,
      rejectUnauthorized: true,
    } as RequestOptions & { autoSelectFamily: boolean };
    const req = httpsRequest(reqOptions, (res) => {
      if (timer) clearTimeout(timer);
      req.setTimeout(0);
      const status = res.statusCode ?? 502;
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      if (status >= 300 && status < 400) {
        res.destroy();
        settled = true;
        cleanup();
        resolve(new Response(null, { status, statusText: res.statusMessage, headers: responseHeaders }));
        return;
      }
      const contentLength = Number(responseHeaders.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
        res.destroy();
        const error = new CustomMcpResponseTooLargeError();
        onOversize?.(error);
        finishReject(error);
        return;
      }
      if (status === 204 || status === 205 || status === 304) {
        settled = true;
        cleanup();
        resolve(new Response(null, { status, statusText: res.statusMessage, headers: responseHeaders }));
        res.resume();
        return;
      }
      const stream = boundedIncomingStream(res, { onDone: cleanup, onOversize });
      operationSignal.addEventListener("abort", () => res.destroy(operationSignal.reason instanceof Error ? operationSignal.reason : new DOMException("Aborted", "AbortError")), { once: true });
      settled = true;
      resolve(new Response(stream, { status, statusText: res.statusMessage, headers: responseHeaders }));
    });
    req.setTimeout(headersTimeoutMs, () => req.destroy(new Error("MCP request timed out.")));
    req.on("error", finishReject);
    operationSignal.addEventListener("abort", () => req.destroy(operationSignal.reason instanceof Error ? operationSignal.reason : new DOMException("Aborted", "AbortError")), { once: true });
    if (operationSignal.aborted) { req.destroy(new DOMException("Aborted", "AbortError")); return; }
    if (body.length) req.write(body);
    req.end();
  });
};

/** Builds the fetch adapter. `onOversize` fires when a response passes MAX_RESPONSE_BYTES, also when the SDK swallows the stream error (SSE). */
function makeSafeMcpFetch(onOversize?: (error: CustomMcpResponseTooLargeError) => void): typeof fetch {
  return async (input, init) => {
  let request = new Request(input, init);
  for (let hop = 0; ; hop++) {
    const response = await safeMcpFetchHop(request.clone(), onOversize);
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || response.status === 304 || !location) return response;
    if (hop >= MAX_REDIRECTS) throw new Error("MCP server redirected too many times.");
    let next: URL;
    try { next = new URL(location, request.url); } catch { throw new Error("MCP server returned an invalid redirect."); }
    normalizeCustomMcpUrl(next.toString());
    const crossOrigin = next.origin !== new URL(request.url).origin;
    if (crossOrigin && next.port && next.port !== "443") throw new CustomMcpUrlError("MCP redirects to another origin must use the default HTTPS port.");
    const keepBody = response.status === 307 || response.status === 308;
    if (!keepBody && request.method !== "GET" && request.method !== "POST") throw new Error("MCP server redirects are disabled.");
    const headers = new Headers(request.headers);
    if (crossOrigin) for (const key of [...headers.keys()]) if (!CROSS_ORIGIN_HEADERS.has(key.toLowerCase())) headers.delete(key);
    const toGet = !keepBody && request.method === "POST";
    if (toGet) { headers.delete("content-type"); headers.delete("content-length"); }
    request = new Request(next, {
      method: toGet ? "GET" : request.method,
      headers,
      signal: request.signal,
      ...(!toGet && request.method === "POST" ? { body: await request.arrayBuffer() } : {}),
    });
  }
  };
}

/** Fetch adapter for the MCP SDK. Follows up to 5 redirects; each hop is fully re-validated and credentials never cross origins. */
export const safeMcpFetch: typeof fetch = makeSafeMcpFetch();

export type CustomMcpTool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  /** annotations.destructiveHint === true. */
  destructive?: boolean;
  /** annotations.readOnlyHint === true. Missing annotations mean NOT read-only (MCP spec: assume the worst). */
  readOnly: boolean;
};

/** One bad tool must not discard the whole server: invalid, duplicate and oversized tools are dropped and the first MAX_TOOLS are kept. */
export function sanitizeRemoteTools(listed: ReadonlyArray<{ name?: unknown; description?: unknown; inputSchema?: unknown; annotations?: { destructiveHint?: unknown; readOnlyHint?: unknown } }>): CustomMcpTool[] {
  const tools: CustomMcpTool[] = [];
  const seen = new Set<string>();
  for (const tool of listed) {
    if (tools.length >= MAX_TOOLS) break;
    if (typeof tool.name !== "string" || tool.name.length < 1 || tool.name.length > 128 || seen.has(tool.name) || !tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) continue;
    const schema = tool.inputSchema as Record<string, unknown>;
    let schemaBytes: number;
    try { schemaBytes = Buffer.byteLength(JSON.stringify(schema), "utf8"); } catch { continue; }
    if (schemaBytes > MAX_TOOL_SCHEMA_BYTES) continue;
    seen.add(tool.name);
    tools.push({
      name: tool.name,
      ...(typeof tool.description === "string" ? { description: tool.description.slice(0, MAX_DESCRIPTION_CHARS) } : {}),
      inputSchema: schema,
      ...(tool.annotations?.destructiveHint === true ? { destructive: true } : {}),
      readOnly: tool.annotations?.readOnlyHint === true,
    });
  }
  return tools;
}

export async function openCustomMcp(
  credentials: { url: string; token?: string },
  options: { signal?: AbortSignal } = {},
): Promise<{
  tools: CustomMcpTool[];
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}> {
  const url = normalizeCustomMcpUrl(credentials.url);
  const headers = new Headers();
  if (credentials.token) {
    if (/[\r\n]/.test(credentials.token) || credentials.token.length > 8_192) throw new Error("Invalid MCP token.");
    headers.set("authorization", `Bearer ${credentials.token}`);
  }
  // The SDK swallows stream errors on SSE responses (the call would hang until its own timeout), so the oversize signal is raced against every call.
  let rejectOversize: (error: CustomMcpResponseTooLargeError) => void = () => undefined;
  const oversized = new Promise<never>((_resolve, reject) => { rejectOversize = reject; });
  oversized.catch(() => undefined);
  const guard = <T>(work: Promise<T>): Promise<T> => Promise.race([work, oversized]);
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: makeSafeMcpFetch((error) => rejectOversize(error)),
    requestInit: { headers, redirect: "error" },
    redirectPolicy: "same-origin",
    reconnectionOptions: { initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
  });
  const client = new Client({ name: "leadta", version: "1.0.0" }, { capabilities: {} });
  let closed = false;
  try {
    await guard(client.connect(transport, { signal: options.signal }));
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    const listing = await guard(client.listTools(undefined, { signal: options.signal, cacheMode: "refresh" }));
    const tools = sanitizeRemoteTools(listing.tools);
    return {
      tools,
      async callTool(name, args) {
        if (closed) throw new Error("MCP connection is closed.");
        if (!tools.some((tool) => tool.name === name)) throw new Error("Unknown MCP tool.");
        if (!args || typeof args !== "object" || Array.isArray(args) || Buffer.byteLength(JSON.stringify(args), "utf8") > MAX_REQUEST_BYTES) throw new Error("Invalid MCP tool arguments.");
        return guard(client.callTool({ name, arguments: args }, { signal: options.signal, timeout: TOOL_CALL_TOTAL_TIMEOUT_MS }));
      },
      /** Returns at once. The session DELETE (short timeout) and the transport shutdown finish in the background. */
      async close() {
        if (closed) return;
        closed = true;
        void (async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([transport.terminateSession(), new Promise<void>((resolve) => { timer = setTimeout(resolve, SESSION_CLOSE_TIMEOUT_MS); })]);
          } catch { /* the server may not support session termination */ }
          finally { if (timer) clearTimeout(timer); }
          await client.close().catch(() => undefined);
        })();
      },
    };
  } catch (error) {
    closed = true;
    await client.close().catch(() => undefined);
    throw error;
  }
}
