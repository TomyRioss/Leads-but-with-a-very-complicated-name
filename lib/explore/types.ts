// Contrato compartido del flujo público /explorar (landing → 5 pasos).
// Servidor (lib/server/explore, app/api/explore) y cliente (app/[locale]/explorar) usan solo estos tipos.

export type ExploreInput =
  | { mode: "text"; description: string }
  | { mode: "web"; url: string }
  | { mode: "services"; offer: string; idealCustomer: string; markets: string };

export type ExploreStep = "research" | "competitors" | "campaigns" | "leads" | "proposals";
export const EXPLORE_STEPS: readonly ExploreStep[] = ["research", "competitors", "campaigns", "leads", "proposals"];

/** Paso 1: ficha del producto. */
export type ExploreProduct = {
  name: string;
  domain: string; // "" si el input fue texto/servicios
  summary: string; // 1–2 oraciones
  location: string; // país o región principal, "" si no se sabe
  country: string; // nombre de país compatible con resolveLocation, "" si no se sabe
};

/** Alcance de un competidor: mismo país/mercado del producto o de otros países / global. */
export type CompetitorScope = "local" | "international";

/**
 * Competidor. `scope`, `summary` y `differentiators` son opcionales: los datos guardados antes del cambio no los tienen
 * (el modal de la tarjeta muestra entonces solo el link). `differentiators`: 2–3 diferencias del producto del usuario frente a este competidor.
 */
export type ExploreCompetitor = { name: string; domain: string; scope?: CompetitorScope; summary?: string; differentiators?: string[] };

/** Paso 2: competidores. */
export type ExploreCompetitors = {
  headline: string; // "No-code small business pages"
  valueProps: string[]; // 3
  buyerSearches: string[]; // 3 búsquedas típicas del comprador
  differentiators?: string[]; // 3–5 diferencias del producto frente a esos competidores; ausente en datos viejos (la UI oculta la sección)
  competitors: ExploreCompetitor[]; // 10–16 (máx. 16): 5–8 locales + 5–8 internacionales; menos si el mercado no tiene más
};

/**
 * Agrupa competidores para la UI. `scoped`: al menos uno trae scope (si no, la UI no muestra subtítulos).
 * Internacional = scope "international"; local = el resto (los viejos sin scope caen en local).
 */
export function splitCompetitors<T extends { scope?: CompetitorScope }>(list: readonly T[]): { scoped: boolean; local: T[]; international: T[] } {
  const local: T[] = [];
  const international: T[] = [];
  let scoped = false;
  for (const item of list) {
    if (item.scope) scoped = true;
    (item.scope === "international" ? international : local).push(item);
  }
  return { scoped, local, international };
}

/** Paso 3: campañas (rubros objetivo). Sin cantidad de empresas: solo afinidad. */
export type ExploreCampaign = {
  id: string; // slug
  name: string; // "Restaurantes"
  icon: "store" | "utensils" | "graduation" | "map-pin" | "briefcase" | "heart-pulse" | "wrench" | "building" | "shopping-cart" | "sparkles";
  fit: number; // 0–100, % de afinidad con su mercado
  pitch: string; // una oración; palabras clave entre **dobles asteriscos**
  pain: string;
  criteria: string[]; // 3
  examples: string[]; // 2–3 tipos de negocio
  keywords: string[]; // 1–3 keywords para Google Maps (en idioma del país)
};

/** Paso 4: lead mínimo para la demo (subset de Lead). */
export type ExploreLead = {
  id: string;
  name: string;
  category: string;
  description?: string; // del perfil o IA; ausente en corridas viejas
  address: string;
  country_code?: string; // ISO 3166-1 alfa-2, ausente en corridas viejas
  city?: string;
  district?: string;
  phone: string;
  whatsapp: string; // número si tiene WhatsApp, "" si no
  email: string;
  website: string;
  maps_url: string;
  average_rating: string;
  review_count: string;
};

/** Paso 5: propuestas. */
export type ExploreProposal = {
  leadId: string;
  channel: "whatsapp" | "gmail";
  to: string; // teléfono o email
  subject: string; // "" para whatsapp
  body: string;
};

export type ExploreRun = {
  token: string; // secreto del navegador, nunca se guarda en claro
  input: ExploreInput;
  campaignId: string; // campaña elegida para buscar leads ("" hasta el paso 3)
  product: ExploreProduct | null;
  competitors: ExploreCompetitors | null;
  campaigns: ExploreCampaign[] | null;
  leads: ExploreLead[] | null;
  proposals: ExploreProposal[] | null;
  linked?: boolean; // ya ligada a una cuenta (arrancada con sesión o reclamada): no pide registro
  masked?: boolean; // solo en respuestas: negocios y propuestas con datos ocultos (visitante sin sesión), ver lib/explore/mask.ts
};

export const EXPLORE_LEAD_COUNT = 50;
export const EXPLORE_PROPOSAL_COUNT = 10;
export const EXPLORE_MIN_MINORITY_CHANNEL = 2;
export const EXPLORE_RUNS_PER_IP_PER_DAY = 3;
/** Corridas por cuenta en 24 h (no se muestra al usuario). */
export const EXPLORE_RUNS_PER_ACCOUNT_PER_DAY = 3;
export const EXPLORE_TOKEN_COOKIE = "leadta_explore";
