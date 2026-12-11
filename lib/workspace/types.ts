// Contrato de "Mis negocios / Mis campañas / Mis propuestas": lo que una corrida de /explorar deja en la cuenta.
// Servidor (lib/server/workspace, app/api/{businesses,sales-campaigns,proposals}) y cliente (app/[locale]/{negocios,campanas,propuestas}) usan solo estos tipos.
import type { ExploreCampaign, ExploreCompetitor } from "@/lib/explore/types";

/** Un negocio del usuario: ficha del producto (paso 1) + mercado y competidores (paso 2). */
export type Business = {
  id: string;
  name: string;
  domain: string; // "" si vino de texto
  summary: string;
  location: string;
  country: string;
  headline: string;
  valueProps: string[];
  buyerSearches: string[];
  competitors: ExploreCompetitor[];
  created: string; // ISO
  // Onboarding (migración 1795500000). Opcionales: negocios viejos o de /explorar no los tienen.
  markets?: BusinessMarket[]; // paso 2
  businessTypes?: string[]; // paso 2: rubros a los que vende
  offerConfirmed?: boolean; // paso 3
  marketsConfirmed?: boolean; // paso 3
  channels?: ProposalChannel[]; // paso 5
  onboardingStep?: OnboardingStep; // paso donde quedó; "done" al terminar
  role?: "owner" | "admin" | "seller"; // rol del usuario en este negocio (equipos); ausente = dueño
};

export type BusinessMarket = { country: string; region: string }; // region "" = todo el país

/** Pasos del onboarding de un negocio, en orden. "done" = completo. */
export const ONBOARDING_STEPS = ["company", "customers", "confirm", "plan", "channels", "capacity"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number] | "done";

// Varios negocios por cuenta, uno activo (users.active_business). El servidor resuelve siempre el activo; nunca confía en un id del cliente sin verificar que sea del usuario.
//   GET   /api/businesses                       → { businesses: Business[], activeId: string } ("" si no hay activo)
//   PATCH /api/businesses/active {businessId}   → { activeId } | 404 not_found (no es del usuario)

/** Campaña de venta de un negocio (paso 3). No confundir con la colección "campaigns" (promos de descuento). */
export type SalesCampaign = {
  id: string;
  businessId: string;
  name: string;
  icon: ExploreCampaign["icon"];
  fit: number; // 0–100
  pitch: string; // **negritas** permitidas
  pain: string;
  criteria: string[];
  examples: string[];
  keywords: string[]; // búsqueda en Google Maps
  batchIds: string[]; // lotes de leads (lead_batches) de esta campaña
  leadCount: number; // suma de result_count de sus lotes
  proposalCount: number | null; // propuestas de la campaña (cualquier estado); null = sin contar (cuenta con muchas propuestas)
  created: string;
};

/** Un punto del análisis de un negocio: título corto + una frase de detalle. */
export type AnalysisPoint = { title: string; detail: string };

/**
 * Análisis IA del negocio (Mis campañas): insights de dónde gana frente a competidores nombrados en cada segmento del ICP (`differentials`)
 * y ángulos para las propuestas, como consejo al vendedor (`strengths`; el nombre del campo es el del registro guardado).
 */
export type BusinessAnalysis = {
  differentials: AnalysisPoint[];
  strengths: AnalysisPoint[];
  generatedAt: string; // ISO
  version: number; // versión del prompt (ANALYSIS_VERSION): un análisis de otra versión se trata como inexistente y se regenera
};

export type ProposalChannel = "whatsapp" | "gmail";
export type ProposalStatus = "draft" | "sent" | "failed";

/** Origen de una propuesta: /explorar (paso 5) o borrador que preparó Leadtita (ORQ-1-0207). Vacío en registros viejos = "explore". */
export type ProposalOrigin = "explore" | "leadtita";

/** Propuesta para un lead: de una campaña (paso 5 de /explorar) o borrador preparado por Leadtita. */
export type Proposal = {
  id: string;
  businessId: string;
  campaignId: string; // "" = sin campaña (borradores de Leadtita)
  source?: ProposalOrigin; // ausente/"" = "explore"
  leadId: string; // registro en "leads"
  leadName: string;
  channel: ProposalChannel;
  to: string; // teléfono o email
  subject: string; // "" en WhatsApp
  body: string;
  status: ProposalStatus;
  error: string; // código del último fallo de envío, "" si no hubo
  sentAt: string; // ISO, "" si no se envió
  created: string;
};

/** Etiqueta de origen de un ítem del subsidebar de /propuestas: "proposal" (de /explorar) o "leadtita" (borrador del bot o mensaje programado). */
export type ProposalFeedSource = "proposal" | "leadtita";
/** Qué es el ítem: "proposal" = registro de proposals (EDITABLE y ENVIABLE por /api/proposals/<id>, venga de /explorar o de Leadtita);
 *  "scheduled" = mensaje que Leadtita dejó programado (scheduled_messages): solo lectura, lo envía el dispatcher de Programados. */
export type ProposalFeedKind = "proposal" | "scheduled";
/** Estado de un mensaje programado de Leadtita (scheduled_messages). */
export type LeadtitaMessageStatus = "scheduled" | "sending" | "queued" | "sent" | "delivered" | "failed" | "cancelled";

/** Ítem unificado del subsidebar (lib/server/proposals-feed.ts). Orden: `date` desc. */
export type ProposalFeedItem = {
  key: string; // único en el feed: `${kind}:${id}`
  kind: ProposalFeedKind;
  source: ProposalFeedSource; // proposal con source "leadtita" → "leadtita"; scheduled → siempre "leadtita"
  id: string; // id del registro en su colección
  channel: ProposalChannel; // scheduled "email" → "gmail"
  leadName: string;
  to: string;
  subject: string;
  body: string;
  status: ProposalStatus | LeadtitaMessageStatus; // ProposalStatus si kind "proposal"
  error: string;
  sendAt: string; // ISO; solo scheduled ("" en propuestas)
  sentAt: string; // ISO, "" si no se envió
  date: string; // ISO: created del registro (orden del feed: date desc, key desc)
  /** Quién la creó/envió; solo lo llena el servidor para dueño y admin. `mine` = la cuenta que pregunta. */
  author?: FeedAuthor;
  /** Id interno del autor (solo en el servidor, se reemplaza por `author` antes de responder). */
  authorId?: string;
};

export type FeedAuthor = { name: string; mine: boolean };

/** Una página de GET /api/proposals. `proposals` = las Proposal de los ítems kind "proposal" de esta página (para editar/enviar). */
export type ProposalFeedPage = {
  /** Negocio efectivo de la página (el activo, o el ?business= validado); "" si no hay negocio activo. */
  businessId?: string;
  proposals: Proposal[];
  items: ProposalFeedItem[];
  totalItems: number | null; // total con los filtros y la búsqueda; solo en la primera página (null con cursor)
  nextCursor: string | null; // null = no hay más
  /** Alcance aplicado: "all" = todo el negocio, "mine" = solo lo propio. Solo dueño y admin pueden alternarlo (`canToggleScope`). */
  scope?: "all" | "mine";
  canToggleScope?: boolean;
};

// API (todas privadas: 401 {error:"unauthorized"} sin sesión; errores como {error: código}; solo datos del usuario):
//   GET   /api/businesses                              → { businesses: Business[], activeId } (más nuevo primero; sin los borrados: businesses.active = false)
//   GET   /api/sales-campaigns[?business=<id>]         → { businessId, campaigns: SalesCampaign[] } (del negocio ACTIVO; ?business= solo override de un negocio vivo propio, si no 404; orden fit desc)
//   GET   /api/businesses/<id>/analysis               → { analysis: BusinessAnalysis | null } (null = todavía no generado); 404 not_found
//   POST  /api/businesses/<id>/analysis {regenerate?}  → { analysis, generated } (IA solo si no hay análisis guardado o regenerate:true); errores: not_found 404 | rate_limited 429 | generate_failed 502
//   POST  /api/sales-campaigns/generate {business}     → { campaigns: SalesCampaign[], generated } (IA paso 3 solo si el negocio no tiene campañas; si ya tiene, generated:false sin IA); errores: invalid_request 400 | not_found 404 | rate_limited 429 | generate_failed 502
//   GET   /api/sales-campaigns/<id>/leads              → { leads: Lead[] } (lib/types Lead; tope 500)
//   POST  /api/sales-campaigns/<id>/search {count?}    → { batchId, created, credits } (busca más leads con keywords+país; cobra créditos como /api/search)
//   GET   /api/proposals?campaign=<id>&business=<id>&q=<texto>&cursor=<token> → ProposalFeedPage (del negocio ACTIVO; ?business= solo override de un negocio vivo propio, si no 404; items = proposals + mensajes programados de Leadtita del negocio, estos solo sin ?campaign=; 50 por página, más nuevo primero)
//   PATCH /api/proposals/<id> {subject?, body?}        → { proposal: Proposal } (solo status "draft" o "failed")
//   POST  /api/proposals/<id>/send                     → { proposal: Proposal } (status "sent");
//         errores: needs_whatsapp | needs_gmail | recipient_missing | limit_reached | already_sent | send_failed
