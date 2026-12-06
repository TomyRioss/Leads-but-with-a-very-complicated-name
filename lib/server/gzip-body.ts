// Request bodies that may arrive gzip-compressed (Vercel rejects bodies over 4.5 MB before the route runs, so big payloads
// are compressed by the client). Detection is by gzip magic bytes, so it works whether or not an intermediary keeps
// Content-Encoding. Both the wire size and the decompressed size are capped while streaming (zip-bomb safe).
import { gunzip } from "node:zlib";

export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "BodyTooLargeError";
  }
}

export class InvalidBodyError extends Error {
  constructor() {
    super("Request body is not valid.");
    this.name = "InvalidBodyError";
  }
}

export const isGzip = (bytes: Uint8Array) => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

/** Gunzips with a hard output cap: zlib aborts as soon as the cap is crossed, nothing past it is ever buffered. */
export function gunzipCapped(input: Uint8Array, maxOutputBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    gunzip(input, { maxOutputLength: maxOutputBytes }, (error, output) => {
      if (!error) return resolve(output);
      const code = (error as NodeJS.ErrnoException).code;
      reject(code === "ERR_BUFFER_TOO_LARGE" || error instanceof RangeError ? new BodyTooLargeError() : new InvalidBodyError());
    });
  });
}

async function readCapped(request: Request, maxBytes: (firstChunk: Uint8Array) => number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let cap = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!chunks.length) cap = maxBytes(value);
      total += value.byteLength;
      if (total > cap) throw new BodyTooLargeError();
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Body as text. Plain bodies are capped at `maxRawBytes`; gzip bodies at `maxCompressedBytes` on the wire and
 * `maxRawBytes` once decompressed. Throws BodyTooLargeError / InvalidBodyError.
 */
export async function readTextBody(request: Request, limits: { maxRawBytes: number; maxCompressedBytes: number }): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > Math.max(limits.maxRawBytes, limits.maxCompressedBytes)) throw new BodyTooLargeError();
  const bytes = await readCapped(request, (first) => (isGzip(first) ? limits.maxCompressedBytes : limits.maxRawBytes));
  const text = isGzip(bytes) ? await gunzipCapped(bytes, limits.maxRawBytes) : Buffer.from(bytes);
  return new TextDecoder("utf-8", { fatal: true }).decode(text);
}
