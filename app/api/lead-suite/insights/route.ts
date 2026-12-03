import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { listLeadDirectory } from "@/lib/server/lead-suite";
import { loadContactsInRange as loadContacts } from "@/lib/server/lead-suite-range";
import {
  computeInsightMetrics,
  fallbackAnalysis,
  localParts,
  MIN_CONTACTS_FOR_ANALYSIS,
  requestDailyAnalysis,
  WEEKLY_HISTORY_MS,
  type DailyAnalysis,
  type InsightLocale,
} from "@/lib/server/lead-suite-insights";
import { resolveBusinessScope } from "@/lib/server/workspace/active";
import { scopeKey, type BusinessScope } from "@/lib/business-scope";
import { PocketBaseRequestError } from "@/lib/server/pocketbase";
import { errorTranslator, localeFrom } from "@/lib/server/locale";
import { uiError } from "@/lib/server/public-error";
import { aiRequestLimit } from "@/lib/server/ai-daily-limit";
import { readAiCache, writeAiCache } from "@/lib/server/ai-cache";

const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 92 * DAY_MS;
const ANALYSIS_WINDOW_DAYS = 30;
const MAX_REFRESHES_PER_DAY = 2;

// ponytail: contador en memoria por instancia solo para mostrar "refreshesLeft"; el tope real es aiRequestLimit (por usuario, en la base).
const refreshSlots = new Map<string, number>();

// Zonas válidas (lista IANA del runtime). La zona cruda nunca forma parte de la clave de caché: solo el día local resultante.
const SUPPORTED_TIME_ZONES = new Set<string>([...Intl.supportedValuesOf("timeZone"), "UTC"]);

const FALLBACK_TTL_DAYS = 1 / 24;
const MODEL_FAILURE_TTL_DAYS = 1 / 144;

/**
 * Análisis diario de Leadtita, compartido entre instancias serverless en la colección `ai_cache` (PocketBase).
 * Clave = usuario + negocio + día + idioma: nunca se comparte entre usuarios y el cliente no puede multiplicarla.
 * El tope de IA (`aiRequestLimit`) corre siempre que haga falta llamar al modelo (sin acierto de caché o con "Actualizar").
 */
async function dailyAnalysis(
  scope: BusinessScope,
  day: string,
  locale: InsightLocale,
  timeZone: string,
  force: boolean,
  beforeModel: () => Promise<Response | null>,
): Promise<DailyAnalysis | Response> {
  const { userId } = scope;
  // scopeKey = dueño + negocio (+ vendedor: ve solo sus lotes, su análisis no se comparte con el del resto del equipo).
  const cacheKey = `insights:v1:${scopeKey(scope)}:${day}:${locale}`;
  if (!force) {
    const hit = await readAiCache<DailyAnalysis>("research", cacheKey);
    if (hit) return hit;
  }
  const now = new Date();
  const to = now.toISOString();
  const from = new Date(now.getTime() - ANALYSIS_WINDOW_DAYS * DAY_MS).toISOString();
  const previousFrom = new Date(now.getTime() - 2 * ANALYSIS_WINDOW_DAYS * DAY_MS).toISOString();
  const [contacts, leads] = await Promise.all([loadContacts(scope, previousFrom, to), listLeadDirectory(scope)]);
  const metrics = computeInsightMetrics(contacts, leads, { from, to, timeZone, now });
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (metrics.totalContacts < MIN_CONTACTS_FOR_ANALYSIS || !apiKey) {
    const fallback = fallbackAnalysis(metrics, locale, now);
    await writeAiCache("research", cacheKey, fallback, FALLBACK_TTL_DAYS);
    return fallback;
  }
  const limited = await beforeModel();
  if (limited) return limited;
  try {
    const analysis = await requestDailyAnalysis(apiKey, metrics, locale, now, userId);
    await writeAiCache("research", cacheKey, analysis, 1);
    return analysis;
  } catch (error) {
    // Un fallo del modelo no se fija por todo el día: el fallback dura minutos y se reintenta.
    console.error("Lead Suite insights model failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    const fallback = fallbackAnalysis(metrics, locale, now);
    await writeAiCache("research", cacheKey, fallback, MODEL_FAILURE_TTL_DAYS);
    return fallback;
  }
}

export async function GET(request: Request) {
  const t = errorTranslator(request);
  let session: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    session = await getCurrentUser(request);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  if (!session) return NextResponse.json({ error: t("signInToContinue") }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const toMs = Date.parse(params.get("to") ?? "") || Date.now();
  const fromMs = Date.parse(params.get("from") ?? "") || toMs - 30 * DAY_MS;
  const timeZone = params.get("tz") ?? "UTC";
  if (fromMs > toMs || toMs - fromMs > MAX_RANGE_MS || !SUPPORTED_TIME_ZONES.has(timeZone)) return NextResponse.json({ error: t("generic") }, { status: 400 });
  const locale: InsightLocale = localeFrom(request, params.get("locale")) === "en" ? "en" : "es";

  const userId = session.user.id;
  let scope: BusinessScope;
  try {
    scope = await resolveBusinessScope(userId);
  } catch {
    return NextResponse.json({ error: t("accountService") }, { status: 503 });
  }
  const day = localParts(new Date().toISOString(), timeZone).date;
  const slotKey = `${userId}:${scope.businessId || "none"}:${day}`;
  let slot = refreshSlots.get(slotKey) ?? 0;
  // Only "Refresh" (while slots remain) skips the shared cache; every model call still goes through aiRequestLimit.
  const force = params.get("refresh") === "1" && slot < MAX_REFRESHES_PER_DAY;
  if (force) {
    slot += 1;
    refreshSlots.set(slotKey, slot);
  }

  try {
    const from = new Date(fromMs).toISOString();
    const to = new Date(toMs).toISOString();
    // Un solo pedido cubre el período anterior (variación por rango) y las 5 semanas de la comparación semanal.
    const previousFrom = new Date(Math.min(fromMs - (toMs - fromMs), toMs - WEEKLY_HISTORY_MS)).toISOString();
    const [contacts, leads, analysis] = await Promise.all([
      loadContacts(scope, previousFrom, to),
      listLeadDirectory(scope),
      dailyAnalysis(scope, day, locale, timeZone, force, () => aiRequestLimit(session.user, t)),
    ]);
    if (analysis instanceof Response) {
      if (force) refreshSlots.set(slotKey, slot - 1);
      return analysis;
    }
    const metrics = computeInsightMetrics(contacts, leads, { from, to, timeZone, weekly: true });
    return NextResponse.json(
      { businessId: scope.businessId, metrics, analysis, refreshesLeft: MAX_REFRESHES_PER_DAY - slot },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    const pb = error instanceof PocketBaseRequestError ? { status: error.status, operation: error.operation, detail: error.detail.slice(0, 500) } : null;
    const detail = pb ? `PocketBase ${pb.status}: ${pb.detail || (error as Error).message}` : error instanceof Error ? error.message : "unknown";
    console.error("Lead Suite insights failed:", error instanceof Error ? error.name : "unknown", pb ?? "");
    return NextResponse.json({ error: uiError(detail, t("generic")) }, { status: 502 });
  }
}
