import { assertPublicUrl } from "@/lib/server/contact-scrape";
import { describeImage, pdfText, sniffKind } from "@/lib/server/leadtita-attachments";
import { rateLimited } from "@/lib/server/rate-limit";

// Leadtita's read_external_link: one public URL -> HTML text and links, PDF text, or an image read with vision.
// It never throws: a failure comes back as { error, reason } so the model can say why instead of guessing.

const HTML_MAX_BYTES = 2_000_000;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 4;
const TEXT_MAX_CHARS = 10_000;
/** Scanned PDFs: pages rendered to images and read with vision, PDF_VISION_PAGES per call (the model continues with startPage). */
const PDF_VISION_PAGES = 6;
const VISION_CONCURRENCY = 3;
/** Daily cap of vision reads (images and scanned-PDF pages) per user, per instance (see rate-limit.ts). */
const VISION_DAILY = { max: 120, windowMs: 86_400_000 } as const;
/** Below this many characters a page is considered empty (JavaScript app or image-only). */
const THIN_TEXT = 200;

const MENU_PROMPT = "Transcribe this page of a business catalog or menu. Output plain text, one line per item as: name | price | short description (omit missing parts). Keep section headings, the original language and the currency symbols exactly as printed. Skip decorative text and logos. If the page has no items or prices, write NONE.";

export type FetchFailure = { ok: false; reason: "invalid_url" | "private_or_unsupported_url" | "timeout" | "unreachable" | "http_error" | "too_large" | "unsupported_content"; status?: number };
export type FetchedFile = { ok: true; url: string; contentType: string; bytes: Uint8Array };

const REASON_HINT: Record<FetchFailure["reason"], string> = {
  invalid_url: "The URL is not valid.",
  private_or_unsupported_url: "Only public http(s) URLs on the default ports can be read.",
  timeout: "The site did not answer in time. Try another page of the same business.",
  unreachable: "The site could not be reached (blocked, offline or bad domain). Try another source.",
  http_error: "The site refused the request or the page does not exist.",
  too_large: "The file is too large to read.",
  unsupported_content: "The content is not HTML, PDF or an image.",
};

/** Public fetch with SSRF guard on every redirect hop, size cap and timeout. */
export async function fetchPublicFile(rawUrl: string, maxBytes = FILE_MAX_BYTES): Promise<FetchedFile | FetchFailure> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return { ok: false, reason: "invalid_url" }; }
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      try { await assertPublicUrl(url); } catch (error) {
        return { ok: false, reason: error instanceof Error && /Private|Unsupported|Credentials/.test(error.message) ? "private_or_unsupported_url" : "unreachable" };
      }
      const response = await fetch(url, {
        redirect: "manual", signal, cache: "no-store",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; leadta-enrichment)", Accept: "text/html,application/pdf,image/*;q=0.9,*/*;q=0.5" },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) return { ok: false, reason: "http_error", status: response.status };
        url = new URL(location, url);
        continue;
      }
      if (!response.ok) { await response.body?.cancel(); return { ok: false, reason: "http_error", status: response.status }; }
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const declared = Number(response.headers.get("content-length") || 0);
      const isHtml = /text\/html|application\/xhtml/.test(contentType);
      // HTML is truncated (the head and body start are enough); files must fit entirely or are refused.
      if (!isHtml && declared > maxBytes) { await response.body?.cancel(); return { ok: false, reason: "too_large" }; }
      const reader = response.body?.getReader();
      if (!reader) return { ok: false, reason: "unreachable" };
      const chunks: Uint8Array[] = [];
      let size = 0;
      const cap = isHtml ? HTML_MAX_BYTES : maxBytes;
      while (size <= cap) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
      }
      await reader.cancel();
      if (!isHtml && size > cap) return { ok: false, reason: "too_large" };
      return { ok: true, url: url.toString(), contentType, bytes: Buffer.concat(chunks).subarray(0, cap) };
    }
    return { ok: false, reason: "unreachable" };
  } catch (error) {
    return { ok: false, reason: error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "unreachable" };
  }
}

const decodeEntities = (value: string) => value
  .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'")
  .replace(/&([aeiouAEIOU])acute;/g, (_m, v: string) => ({ a: "á", e: "é", i: "í", o: "ó", u: "ú", A: "Á", E: "É", I: "Í", O: "Ó", U: "Ú" })[v] ?? v)
  .replace(/&#(\d+);/g, (_match, code: string) => { const point = Number(code); return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ""; });

const MENU_LABEL = /men[uú]|carta|cat[aá]logo|catalog|precio|price|pdf|pedir|order|domicilio|delivery/i;
const NOISE_HOST = /(^|\.)(facebook|instagram|twitter|x|tiktok|youtube|linkedin|google|apple|linktr|wa|whatsapp|t|telegram)\.(com|ee|me|link|org)$/i;

/** HTML page: visible text, brand images, same-site links, external links (link-in-bio hubs list the menu there) and PDF/image documents. */
function readHtml(page: { url: string; html: string }) {
  const { html } = page;
  const text = decodeEntities(html
    .replace(/<(script|style|noscript|svg|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " "))
    .replace(/[ \t]+/g, " ").replace(/\n[ \t]+/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
    .slice(0, TEXT_MAX_CHARS);
  const title = decodeEntities(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]*>/g, " ").trim().slice(0, 200) ?? "");
  const absolute = (value: string | undefined) => { try { return value ? new URL(value.replace(/&amp;/gi, "&"), page.url).toString() : undefined; } catch { return undefined; } };
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1];
  const tags = (name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "gi")) ?? [];
  const logo = absolute(attr(tags("img").find((tag) => /logo/i.test(tag)) ?? "", "src"));
  const ogImage = absolute(attr(tags("meta").find((tag) => /property\s*=\s*["']og:image["']/i.test(tag)) ?? "", "content"));
  const icon = absolute(attr(tags("link").find((tag) => /rel\s*=\s*["'][^"']*icon/i.test(tag)) ?? "", "href"));
  const host = new URL(page.url).host;
  const seen = new Set<string>();
  const links: { url: string; label: string }[] = [];
  const externalLinks: { url: string; label: string }[] = [];
  for (const [, href, label] of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absolute(href);
    if (!url || seen.has(url) || url === page.url || !/^https?:/i.test(url)) continue;
    seen.add(url);
    const entry = { url, label: decodeEntities(label.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 80) };
    if (new URL(url).host === host) { if (links.length < 30) links.push(entry); }
    else if (externalLinks.length < 60) externalLinks.push(entry);
  }
  // Menu-like links first; social/messaging noise last, and capped, so a link-in-bio page shows its menu links.
  const rank = (entry: { url: string; label: string }) => (MENU_LABEL.test(entry.label) || MENU_LABEL.test(entry.url) ? 0 : NOISE_HOST.test(new URL(entry.url).hostname) ? 2 : 1);
  const external = externalLinks.sort((a, b) => rank(a) - rank(b)).slice(0, 20);
  // PDF and image files referenced by the page (flipbook viewers such as heyzine embed the PDF URL in the HTML).
  const documents = [...new Set([...html.matchAll(/https?:\\?\/\\?\/[^\s"'<>\\]+?\.(?:pdf|jpe?g|png|webp)(?=[?"'\s<>\\]|$)/gi)].map((match) => match[0].replace(/\\\//g, "/")))]
    .filter((url) => !/thumb|favicon|sprite|icon|logo|linktr\.ee\/(og|sticker)\//i.test(url)).slice(0, 8);
  const metaDescription = decodeEntities(attr(tags("meta").find((tag) => /name\s*=\s*["']description["']/i.test(tag)) ?? "", "content") ?? "").slice(0, 500);
  const jsonLd = html.match(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i)?.[1]?.replace(/\s+/g, " ").trim().slice(0, 3000) ?? "";
  const thin = text.length < THIN_TEXT;
  return {
    url: page.url, title, text,
    images: { logo, ogImage, icon },
    links,
    ...(external.length ? { externalLinks: external } : {}),
    ...(documents.length ? { documents } : {}),
    ...(thin && metaDescription ? { metaDescription } : {}),
    ...(thin && jsonLd ? { structuredData: jsonLd } : {}),
    ...(thin ? { note: documents.length ? "Little visible text: the content is in the listed documents (PDF/images); call read_external_link on them." : externalLinks.length ? "Little visible text: this looks like a link hub; open its externalLinks (menu, catalog) with read_external_link." : "Little visible text: the page probably renders in the browser (JavaScript) so its content is not in the HTML. Try another page, a PDF/menu link or web_search." } : {}),
  };
}

async function runLimited<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await task(items[index]); }
  }));
  return results;
}

/** Scanned PDF: first pages rendered to JPEG-sized PNGs and read with vision. */
async function readScannedPdf(bytes: Uint8Array, apiKey: string, userId: string, startPage: number) {
  const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const first = Math.min(Math.max(1, startPage), pdf.numPages);
  const pages = Array.from({ length: Math.min(PDF_VISION_PAGES, pdf.numPages - first + 1) }, (_, index) => first + index);
  const transcripts = await runLimited(pages, VISION_CONCURRENCY, async (page) => {
    try {
      const image = new Uint8Array(await renderPageAsImage(pdf, page, { canvasImport: () => import("@napi-rs/canvas"), width: 1100 }));
      const text = (await describeImage(image, "image/png", apiKey, undefined, userId, MENU_PROMPT)).trim();
      return text && text !== "NONE" ? `[page ${page}]\n${text}` : "";
    } catch { return ""; }
  });
  return { totalPages: pdf.numPages, first, last: pages[pages.length - 1], text: transcripts.filter(Boolean).join("\n\n") };
}

export async function readExternalResource(userId: string, rawUrl: unknown, rawStartPage?: unknown): Promise<Record<string, unknown>> {
  if (typeof rawUrl !== "string" || rawUrl.length > 2000) return { error: "Provide one public http(s) URL.", reason: "invalid_url" };
  const file = await fetchPublicFile(rawUrl);
  if (!file.ok) return { error: REASON_HINT[file.reason], reason: file.reason, ...(file.status ? { status: file.status } : {}) };
  const sniffed = sniffKind(file.bytes, "file.bin");
  const apiKey = process.env.OPENROUTER_API_KEY;
  const visionAllowed = () => Boolean(apiKey) && !rateLimited(`leadtita-vision-read:${userId}`, VISION_DAILY.max, VISION_DAILY.windowMs);

  if (sniffed?.kind === "pdf") {
    let text = "";
    try { text = (await pdfText(file.bytes)).replace(/\s+/g, " ").trim(); } catch { /* scanned or malformed: tried below */ }
    if (text.length >= THIN_TEXT) return { url: file.url, kind: "pdf", text: text.slice(0, TEXT_MAX_CHARS) };
    if (!visionAllowed()) return { url: file.url, kind: "pdf", error: "The PDF has no selectable text (scanned images) and image reading is not available right now.", reason: "scanned_pdf" };
    try {
      const scanned = await readScannedPdf(file.bytes, apiKey!, userId, Number.isInteger(rawStartPage) ? Number(rawStartPage) : 1);
      if (!scanned.text) return { url: file.url, kind: "pdf", error: "The PDF is scanned images and no item text could be read from them.", reason: "scanned_pdf" };
      return { url: file.url, kind: "pdf", source: "vision", text: scanned.text.slice(0, TEXT_MAX_CHARS), pages: `${scanned.first}-${scanned.last} of ${scanned.totalPages}`, ...(scanned.last < scanned.totalPages ? { note: `Scanned PDF: pages ${scanned.first}-${scanned.last} of ${scanned.totalPages} were read. Call read_external_link again with startPage ${scanned.last + 1} for the rest (menus list their items across pages).` } : {}) };
    } catch { return { url: file.url, kind: "pdf", error: "The PDF could not be rendered.", reason: "scanned_pdf" }; }
  }

  if (sniffed?.kind === "image") {
    if (!visionAllowed()) return { url: file.url, kind: "image", error: "Image reading is not available right now.", reason: "vision_unavailable" };
    try {
      const text = (await describeImage(file.bytes, sniffed.mime, apiKey!, undefined, userId, MENU_PROMPT)).trim();
      return text && text !== "NONE" ? { url: file.url, kind: "image", source: "vision", text: text.slice(0, TEXT_MAX_CHARS) } : { url: file.url, kind: "image", error: "No items or text could be read from the image.", reason: "empty_image" };
    } catch { return { url: file.url, kind: "image", error: "The image could not be read.", reason: "vision_unavailable" }; }
  }

  if (!/text\/html|application\/xhtml/.test(file.contentType)) return { error: REASON_HINT.unsupported_content, reason: "unsupported_content" };
  return readHtml({ url: file.url, html: new TextDecoder().decode(file.bytes) });
}
