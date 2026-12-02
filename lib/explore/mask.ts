// Enmascarado de datos de negocios para visitantes sin sesión en /explorar (puro: lo usan el servidor y el cliente).
// El servidor lo aplica a toda respuesta de /api/explore* sin sesión; los datos completos siguen guardados para el reclamo.
import type { ExploreLead, ExploreProposal, ExploreRun } from "./types";

const STAR = "*";
const MAX_STARS = 4;
// Letras, números y marcas combinadas: una "palabra" a enmascarar. Todo lo demás (espacios, puntuación) queda igual.
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
// Segundo nivel de dominios con sufijo de país (com.ar, co.uk, gob.mx).
const SECOND_LEVEL = new Set(["com", "net", "org", "gov", "gob", "edu", "co", "ac", "or", "go", "mil"]);
const MIN_KNOWN = 4;

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const graphemes = (value: string): string[] => (segmenter ? Array.from(segmenter.segment(value), (part) => part.segment) : Array.from(value));

/** Deja `keep` caracteres visibles y el resto como asteriscos (acotados). */
function hide(value: string, keep: number): string {
  const chars = graphemes(value);
  const shown = Math.min(keep, Math.max(chars.length - 1, 0));
  const stars = Math.min(Math.max(chars.length - shown, 1), MAX_STARS);
  return chars.slice(0, shown).join("") + STAR.repeat(stars);
}

/** Palabra de nombre: 4+ letras muestran 2, 2-3 muestran 1, una sola letra se oculta entera. */
function hideWord(word: string): string {
  const length = graphemes(word).length;
  return hide(word, length >= 4 ? 2 : length >= 2 ? 1 : 0);
}

/** Cada palabra deja sus primeras letras: "Café Armenia" → "Ca** Ar***". Vacío queda vacío. */
export function maskText(value: string): string {
  return value.normalize("NFC").replace(WORD, hideWord);
}

/** Cantidad de caracteres a ocultar: la mitad final (redondeo hacia abajo), al menos 1 si hay algo. */
const hiddenCount = (total: number): number => (total ? Math.max(Math.floor(total / 2), 1) : 0);

/**
 * Regla única de nombre y contacto: se conserva la mitad inicial de los caracteres y el 50% final pasa a asteriscos.
 * "Wodes | Agencia de Marketing" → "Wodes | Agencia**************". Vacío o solo espacios queda igual.
 */
export function maskHalf(value: string): string {
  const text = value.normalize("NFC");
  if (!text.trim()) return text;
  const chars = graphemes(text);
  const keep = chars.length - hiddenCount(chars.length);
  return chars.slice(0, keep).join("") + STAR.repeat(chars.length - keep);
}

export const maskName = maskHalf;

/** Teléfono/WhatsApp: separadores intactos y el 50% final de los dígitos en asteriscos: "5491155894900" → "5491155******". */
export function maskPhone(value: string): string {
  const total = value.match(/\d/g)?.length ?? 0;
  const keep = total - hiddenCount(total);
  let index = 0;
  return value.replace(/\d/g, (digit) => (index++ < keep ? digit : STAR));
}

/** Etiquetas del dominio enmascaradas salvo el sufijo (.com, .com.ar). */
function maskHost(host: string, keep: number): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length < 2) return hide(host, keep);
  const sld = labels[labels.length - 2];
  const suffix = labels.length >= 3 && labels[labels.length - 1].length === 2 && SECOND_LEVEL.has(sld.toLowerCase()) ? 2 : 1;
  const open = labels.slice(0, labels.length - suffix).map((label) => hide(label, keep));
  return [...open, ...labels.slice(labels.length - suffix)].join(".");
}

/** Email: el 50% final del texto completo en asteriscos: "contacto@nomada.com.ar" → "contacto@n***********". */
export const maskEmail = (value: string): string => maskHalf(value.trim());

/** URL o dominio: solo el host enmascarado ("https://www.cafearmenia.com/menu" → "ca*****.com"); ruta, consulta y credenciales se descartan. */
export function maskUrl(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  const host = raw.replace(/^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:)/i, "").replace(/[/?#].*$/, "").replace(/^.*@/, "").replace(/:\d+$/, "").replace(/^www\./i, "");
  return host.includes(".") ? maskHost(host, 2) : maskText(host);
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Reemplaza cada ocurrencia (sin distinguir mayúsculas) por su versión enmascarada; las más largas primero. */
function replaceAll(text: string, pairs: ReadonlyArray<readonly [string, string]>, ignoreCase = true): string {
  const usable = pairs.filter(([from]) => from.length >= MIN_KNOWN).sort((a, b) => b[0].length - a[0].length);
  if (!text || !usable.length) return text;
  const lookup = new Map<string, string>();
  for (const [from, to] of usable) if (!lookup.has(ignoreCase ? from.toLowerCase() : from)) lookup.set(ignoreCase ? from.toLowerCase() : from, to);
  const pattern = new RegExp(usable.map(([from]) => escapeRegex(from)).join("|"), ignoreCase ? "giu" : "gu");
  return text.replace(pattern, (match) => lookup.get(ignoreCase ? match.toLowerCase() : match) ?? match);
}

/** Variantes con las que un texto puede nombrar al negocio: completo, antes de un separador y las dos primeras palabras. */
function nameVariants(name: string): string[] {
  const full = name.trim();
  const variants = new Set([full]);
  const head = full.split(/\s[-–—|·•:]\s|[,(|]/)[0]?.trim();
  if (head) variants.add(head);
  const words = full.split(/\s+/);
  if (words.length >= 3) variants.add(words.slice(0, 2).join(" "));
  return [...variants].filter((item) => item.length >= MIN_KNOWN);
}

/** Pares [dato real, enmascarado] de un negocio, para limpiar los textos que lo mencionan. */
function leadPairs(lead: ExploreLead): Array<[string, string]> {
  const pairs: Array<[string, string]> = nameVariants(lead.name).map((variant) => [variant, maskName(variant)]);
  if (lead.email) pairs.push([lead.email, maskEmail(lead.email)]);
  if (lead.phone) pairs.push([lead.phone, maskPhone(lead.phone)]);
  if (lead.whatsapp) pairs.push([lead.whatsapp, maskPhone(lead.whatsapp)], [`+${lead.whatsapp.replace(/^\+/, "")}`, maskPhone(`+${lead.whatsapp.replace(/^\+/, "")}`)]);
  if (lead.website) {
    const clean = lead.website.trim();
    pairs.push([clean, maskUrl(clean)]);
    const host = clean.replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "");
    pairs.push([host, maskUrl(host)], [host.replace(/^www\./i, ""), maskUrl(host)]);
  }
  return pairs;
}

/** Texto libre generado desde datos del negocio (descripción de Maps/IA): datos conocidos y cualquier email, URL o teléfono suelto. */
function maskLooseText(text: string, lead: ExploreLead): string {
  return replaceAll(text, leadPairs(lead))
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, (match) => maskEmail(match))
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/giu, (match) => maskUrl(match))
    .replace(/\+?\d[\d\s().-]{5,}\d/gu, (match) => maskPhone(match));
}

/** Negocio sin datos de contacto reales: nombre, dirección, teléfono, WhatsApp, email y web enmascarados; link de Maps fuera. Ciudad, rubro y clientes quedan. */
export function maskLead(lead: ExploreLead): ExploreLead {
  return {
    ...lead,
    name: maskName(lead.name),
    description: lead.description === undefined ? undefined : maskLooseText(lead.description, lead),
    address: maskText(lead.address),
    phone: maskPhone(lead.phone),
    whatsapp: maskPhone(lead.whatsapp),
    email: maskEmail(lead.email),
    website: maskUrl(lead.website),
    maps_url: "",
  };
}

/** Propuesta con el destinatario enmascarado y el nombre/datos del negocio enmascarados dentro del asunto y el cuerpo. */
export function maskProposal(proposal: ExploreProposal, leads: readonly ExploreLead[]): ExploreProposal {
  const lead = leads.find((item) => item.id === proposal.leadId);
  const clean = (text: string) => (lead ? replaceAll(text, leadPairs(lead)) : text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, (match) => maskEmail(match)).replace(/\+?\d[\d\s().-]{5,}\d/gu, (match) => maskPhone(match)));
  return { ...proposal, to: proposal.channel === "gmail" ? maskEmail(proposal.to) : maskPhone(proposal.to), subject: clean(proposal.subject), body: clean(proposal.body) };
}

export const maskLeads = (leads: readonly ExploreLead[]): ExploreLead[] => leads.map(maskLead);
export const maskProposals = (proposals: readonly ExploreProposal[], leads: readonly ExploreLead[]): ExploreProposal[] => proposals.map((proposal) => maskProposal(proposal, leads));

/** Corrida para un visitante sin sesión: leads y propuestas enmascarados, `masked: true`. */
export function maskRun<T extends Pick<ExploreRun, "leads" | "proposals">>(run: T): T & { masked: true } {
  const leads = run.leads ?? [];
  return { ...run, leads: run.leads ? maskLeads(leads) : null, proposals: run.proposals ? maskProposals(run.proposals, leads) : null, masked: true };
}

/**
 * Texto editado sobre una propuesta enmascarada → texto con los datos reales del negocio. El visitante edita lo que ve
 * (con "Ca** Ar***"); el servidor lo devuelve a "Café Armenia" antes de guardarlo.
 */
export function restoreLeadText(text: string, lead: ExploreLead | undefined): string {
  if (!lead) return text;
  const pairs = leadPairs(lead).map(([real, masked]) => [masked, real] as const).filter(([masked, real]) => masked !== real);
  return replaceAll(text, pairs, false);
}

/** Mensaje NDJSON de un paso de /explorar (ver app/api/explore/[step]/route.ts). */
export type StepMessage = { t?: string; reset?: true; item?: ExploreProposal; data?: unknown; masked?: true; error?: string };

/**
 * Cada mensaje del stream de un paso, tal como lo recibe un visitante sin sesión. Falla cerrado: el texto crudo del
 * modelo (`t`, `reset`) no se manda nunca, `item` y `data` salen enmascarados y cualquier otro campo se descarta.
 * `leads` son los negocios de la corrida (para limpiar los textos de las propuestas); null = mensaje omitido.
 */
export function visitorMessage(step: string, message: StepMessage, leads: readonly ExploreLead[]): StepMessage | null {
  if (typeof message.error === "string") return { error: message.error };
  if (message.item) return { item: maskProposal(message.item, leads) };
  if ("data" in message) {
    const data = message.data;
    if (step === "leads" && Array.isArray(data)) return { data: maskLeads(data as ExploreLead[]), masked: true };
    if (step === "proposals" && Array.isArray(data)) return { data: maskProposals(data as ExploreProposal[], leads), masked: true };
    return { data: null, masked: true };
  }
  return null;
}
