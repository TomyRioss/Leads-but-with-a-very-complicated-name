// Logo y cuenta de una conexión MCP: validación y lectura de bytes sin red (el selfcheck las corre con node plano).

/** Tope de bytes de un logo descargado o guardado. */
export const MAX_ICON_BYTES = 64 * 1024;
/** Tope de caracteres del logo propio guardado (URL https o data URL ya reducida por el navegador). */
export const MAX_ICON_VALUE_CHARS = 20_000;
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

export type IconType = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/x-icon";

/** Tipo real de la imagen según sus primeros bytes. Nunca confía en el Content-Type remoto; el SVG no se acepta. */
export function sniffImage(bytes: Uint8Array): IconType | null {
  const at = (index: number) => bytes[index] ?? -1;
  if (bytes.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "image/png";
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return "image/gif";
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return "image/webp";
  if (bytes.length >= 6 && at(0) === 0 && at(1) === 0 && at(2) === 1 && at(3) === 0 && at(4) > 0) return "image/x-icon";
  return null;
}

/** Bytes de un data URL de logo propio, o null si no es una imagen PNG/JPEG/WebP válida y chica. */
export function decodeIconDataUrl(value: string): { bytes: Uint8Array; type: IconType } | null {
  if (value.length > MAX_ICON_VALUE_CHARS) return null;
  const match = DATA_URL.exec(value);
  if (!match) return null;
  const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
  const type = sniffImage(bytes);
  if (bytes.length === 0 || bytes.length > MAX_ICON_BYTES || !type || type !== `image/${match[1]}`) return null;
  return { bytes, type };
}

/** Valor de logo propio listo para guardar: null borra el logo; una URL https pública (se descarga en el servidor al mostrarla) o un data URL chico. */
export function normalizeIconInput(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const text = value.trim();
  if (!text) return { ok: true, value: null };
  if (text.startsWith("data:")) return decodeIconDataUrl(text) ? { ok: true, value: text } : { ok: false };
  if (text.length > 500) return { ok: false };
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return { ok: false };
    return { ok: true, value: url.toString() };
  } catch { return { ok: false }; }
}

/** Candidatos de ícono declarados en el HTML (`<link rel="icon">`), absolutos y https, los de mayor resolución primero. */
export function faviconLinks(html: string, baseUrl: string): string[] {
  const found: { href: string; score: number }[] = [];
  for (const tag of html.slice(0, 100_000).match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
    const rel = attr("rel");
    const href = attr("href");
    const relValue = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? "").toLowerCase();
    const hrefValue = (href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
    if (!hrefValue || !/(^|\s)(icon|shortcut icon|apple-touch-icon)(\s|$)/.test(relValue) || /mask-icon/.test(relValue)) continue;
    let absolute: URL;
    try { absolute = new URL(hrefValue.replace(/&amp;/g, "&"), baseUrl); } catch { continue; }
    if (absolute.protocol !== "https:" || absolute.username || absolute.password || /\.svg(\?|$)/i.test(absolute.pathname)) continue;
    const sizes = attr("sizes");
    const size = Number.parseInt((sizes?.[1] ?? sizes?.[2] ?? sizes?.[3] ?? "").split("x")[0] ?? "", 10);
    found.push({ href: absolute.toString(), score: (relValue.includes("apple") ? 1 : 0) + (Number.isFinite(size) ? Math.min(size, 256) / 256 : 0.1) });
  }
  return [...new Set(found.sort((a, b) => b.score - a.score).map((item) => item.href))].slice(0, 3);
}

/** Email, nombre o usuario del id_token OIDC que guardó el flujo OAuth (solo para mostrar; no se usa para decidir acceso). */
export function accountFromTokens(tokens: Record<string, unknown> | undefined): string | undefined {
  const idToken = tokens?.id_token;
  if (typeof idToken !== "string" || idToken.length > 8000) return undefined;
  const payload = idToken.split(".")[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    for (const key of ["email", "preferred_username", "name"]) {
      const value = claims[key];
      if (typeof value === "string" && value.trim() && !/[\u0000-\u001f\u007f]/.test(value)) return value.trim().slice(0, 80);
    }
  } catch { /* token opaco o ilegible: sin cuenta */ }
  return undefined;
}
