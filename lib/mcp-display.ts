/** Lenguaje natural para operaciones y datos de servidores MCP externos: nunca JSON ni nombres técnicos en pantalla. */
export type DisplayLocale = "es" | "en";
export type Segment = { text: string; href?: string };
export type DisplayField = { label: string; segments: Segment[] };
export type ResultView = {
  image: { src: string; alt: string } | null;
  fields: DisplayField[];
  /** Texto plano con links, cuando la respuesta no es estructurada. */
  text: Segment[] | null;
  /** Mensaje natural para respuestas con error; null si solo había detalle técnico. */
  error: string | null;
};

const WORDS: Record<DisplayLocale, Record<string, string>> = {
  es: { user: "usuario", users: "usuarios", name: "nombre", email: "email", mail: "email", phone: "teléfono", message: "mensaje", url: "enlace", link: "enlace", type: "tipo", title: "título", description: "descripción", status: "estado", date: "fecha", content: "contenido", text: "texto", image: "imagen", file: "archivo", business: "negocio", company: "empresa", target: "destino", address: "dirección", country: "país", city: "ciudad", number: "número", code: "código", token: "token", qr: "QR", id: "ID", ids: "IDs", api: "API", mime: "tipo de" },
  en: { qr: "QR", id: "ID", ids: "IDs", api: "API", url: "link", mail: "email", mime: "MIME" },
};
const VERBS: Record<string, [string, string]> = {
  get: ["Obtener", "Get"], fetch: ["Obtener", "Get"], read: ["Leer", "Read"], list: ["Listar", "List"], search: ["Buscar", "Search"], find: ["Buscar", "Find"],
  create: ["Crear", "Create"], add: ["Agregar", "Add"], new: ["Crear", "Create"], update: ["Actualizar", "Update"], set: ["Configurar", "Set"], edit: ["Editar", "Edit"],
  delete: ["Eliminar", "Delete"], remove: ["Quitar", "Remove"], send: ["Enviar", "Send"], check: ["Revisar", "Check"], start: ["Iniciar", "Start"], stop: ["Detener", "Stop"],
  connect: ["Conectar", "Connect"], disconnect: ["Desconectar", "Disconnect"], generate: ["Generar", "Generate"], upload: ["Subir", "Upload"], download: ["Descargar", "Download"],
  publish: ["Publicar", "Publish"], sync: ["Sincronizar", "Sync"], run: ["Ejecutar", "Run"], open: ["Abrir", "Open"], close: ["Cerrar", "Close"],
};
const MAX_FIELDS = 40;
const MAX_DEPTH = 4;
const MAX_TEXT = 300;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;
const TECHNICAL = /\n\s+at\s|\bat\s+\S+\s*\(|node_modules|\.(?:js|ts|py):\d+|Traceback|\bE(?:CONN|TIMEDOUT|NOTFOUND)\w*|Unexpected token|\bundefined\b|\[object /i;

function splitWords(key: string) {
  return key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[\s_.\-/]+/).filter(Boolean).map((word) => word.toLowerCase());
}

function sentence(words: string[]) {
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `userId` -> "Usuario", `mimeType` -> "Tipo de archivo", `phone_number` -> "Teléfono número". */
export function humanizeKey(key: string, locale: DisplayLocale): string {
  let words = splitWords(key);
  if (!words.length) return key;
  if (words.length > 1 && words.at(-1) === "id") words = words.slice(0, -1);
  if (words.join(" ") === "mime type") return locale === "es" ? "Tipo de archivo" : "File type";
  const dictionary = WORDS[locale];
  return sentence(words.map((word) => dictionary[word] ?? word));
}

/** `get_qr` -> "Obtener QR" / "Get QR". */
export function humanizeOperation(operation: string, locale: DisplayLocale): string {
  const words = splitWords(operation);
  if (!words.length) return operation;
  const index = locale === "es" ? 0 : 1;
  const verb = VERBS[words[0]]?.[index];
  const dictionary = WORDS[locale];
  const rest = words.slice(verb ? 1 : 0).map((word) => dictionary[word] ?? word);
  if (verb) return [verb, ...rest].join(" ");
  return sentence(rest);
}

function abbreviateId(value: string) {
  return value.length >= 20 && /^[A-Za-z0-9_-]+$/.test(value) ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

/** Splits text into plain and clickable (http/https) pieces. */
export function linkify(text: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const url = raw.replace(/[.,;:!?]+$/, "");
    const start = match.index ?? 0;
    if (start > last) segments.push({ text: text.slice(last, start) });
    segments.push({ text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

type Leaf = { path: string[]; value: string };

type Collected = { leaves: Leaf[]; images: string[] };

function collect(value: unknown, path: string[], out: Collected, locale: DisplayLocale) {
  const { leaves } = out;
  if (leaves.length >= MAX_FIELDS || value === null || value === undefined) return;
  if (typeof value === "string") {
    const text = value.trim();
    if (DATA_IMAGE.test(text)) out.images.push(text);
    else if (text) leaves.push({ path, value: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : abbreviateId(text) });
  } else if (typeof value === "number" || typeof value === "bigint") {
    leaves.push({ path, value: String(value) });
  } else if (typeof value === "boolean") {
    leaves.push({ path, value: locale === "es" ? (value ? "Sí" : "No") : (value ? "Yes" : "No") });
  } else if (Array.isArray(value)) {
    if (value.every((item) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
      const parts = value.filter((item) => item !== null && item !== "").map((item) => typeof item === "string" ? abbreviateId(item) : typeof item === "boolean" ? (locale === "es" ? (item ? "Sí" : "No") : (item ? "Yes" : "No")) : String(item));
      if (parts.length) leaves.push({ path, value: parts.join(", ") });
    } else if (path.length < MAX_DEPTH) {
      value.slice(0, 10).forEach((item, index) => collect(item, [...path, String(index + 1)], out, locale));
    }
  } else if (typeof value === "object" && path.length < MAX_DEPTH) {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) collect(item, [...path, key], out, locale);
  }
}

function toFields(value: unknown, locale: DisplayLocale, skipKeys: string[] = []): { fields: DisplayField[]; images: string[] } {
  const source = value && typeof value === "object" && !Array.isArray(value) && skipKeys.length
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !skipKeys.includes(key)))
    : value;
  const out: Collected = { leaves: [], images: [] };
  collect(source, [], out, locale);
  const { leaves } = out;
  const labelOf = (path: string[], withParent: boolean) => {
    const last = path.at(-1) ?? "";
    const named = path.filter((part) => !/^\d+$/.test(part));
    const base = /^\d+$/.test(last) ? `${humanizeKey(named.at(-1) ?? "", locale)} ${last}` : humanizeKey(last, locale);
    if (!withParent || named.length < 2) return base || (locale === "es" ? "Dato" : "Value");
    return `${humanizeKey(named.at(-2)!, locale)} · ${base}`;
  };
  const counts = new Map<string, number>();
  for (const leaf of leaves) counts.set(labelOf(leaf.path, false), (counts.get(labelOf(leaf.path, false)) ?? 0) + 1);
  const fields = leaves.map((leaf) => {
    const plain = labelOf(leaf.path, false);
    return { label: (counts.get(plain) ?? 0) > 1 ? labelOf(leaf.path, true) : plain, segments: linkify(leaf.value) };
  });
  return { fields, images: out.images };
}

/** Datos que se enviarán: lista clave -> valor en lenguaje natural. */
export function describeArguments(args: unknown, locale: DisplayLocale): DisplayField[] {
  return toFields(args, locale).fields;
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try { return JSON.parse(trimmed); } catch { return undefined; }
}

function errorMessage(parsed: unknown, text: string): string | null {
  const pick = (value: unknown): string | null => {
    if (typeof value === "string") return value;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      for (const key of ["message", "error", "detail", "description", "reason"]) {
        const found = pick(record[key]);
        if (found) return found;
      }
    }
    return null;
  };
  const raw = parsed === undefined ? text : pick(parsed);
  const clean = raw?.replace(/\s+/g, " ").trim() ?? "";
  if (!clean || TECHNICAL.test(raw ?? "") || /^[{[]/.test(clean)) return null;
  return clean.length > 240 ? `${clean.slice(0, 240)}…` : clean;
}

/** Respuesta del servidor: imagen, links y campos legibles; nunca JSON. */
export function describeResult(text: string, locale: DisplayLocale, isError = false): ResultView {
  const parsed = parseJson(text);
  if (isError) return { image: null, fields: [], text: null, error: errorMessage(parsed, text) };
  if (parsed === undefined || parsed === null || typeof parsed !== "object") {
    return { image: null, fields: [], text: linkify(parsed === undefined ? text : String(parsed)), error: null };
  }
  let image: ResultView["image"] = null;
  const alt = locale === "es" ? "Imagen enviada por el servidor" : "Image sent by the server";
  const skip: string[] = [];
  if (!Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    const mime = typeof record.mimeType === "string" ? record.mimeType : typeof record.mime_type === "string" ? record.mime_type : "";
    if (/^image\/(?:png|jpeg|gif|webp)$/.test(mime)) {
      const url = typeof record.url === "string" && /^https?:\/\//.test(record.url) ? record.url : "";
      const data = typeof record.data === "string" && /^[A-Za-z0-9+/=]+$/.test(record.data) ? `data:${mime};base64,${record.data}` : "";
      if (url || data) { image = { src: url || data, alt }; skip.push(...(typeof record.mimeType === "string" ? ["mimeType"] : ["mime_type"]), ...(data && !url ? ["data"] : [])); }
    }
  }
  const { fields, images } = toFields(parsed, locale, skip);
  if (!image && images[0]) image = { src: images[0], alt };
  return { image, fields, text: null, error: null };
}
