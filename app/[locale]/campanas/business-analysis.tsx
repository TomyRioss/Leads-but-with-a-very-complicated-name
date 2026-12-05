"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2, PencilLine, ShieldCheck, Swords, type LucideProps } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { BusinessEditDialog } from "@/app/[locale]/negocios/business-edit-dialog";
import { ACTIVE_BUSINESS_EVENT } from "@/app/active-business";
import { analysisInputsChanged } from "@/lib/workspace/business-analysis-inputs";
import type { AnalysisPoint, Business, BusinessAnalysis } from "@/lib/workspace/types";
import { ErrorBanner, FOCUS, requestJson, useErrorMessage } from "@/app/workspace/workspace-ui";

const CARD = "min-w-0 rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-7";

/** Una columna del análisis: encabezado con ícono y lista numerada de puntos (título + una frase). */
function PointsBlock({ Icon, title, hint, points, emptyText }: { Icon: ComponentType<LucideProps>; title: string; hint: string; points: AnalysisPoint[]; emptyText: string }) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--lime) text-(color:--ink)" aria-hidden="true"><Icon size={18} /></span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
          <p className="text-xs text-(color:--muted)">{hint}</p>
        </div>
      </div>
      {points.length ? (
        <ol aria-label={title} className="mt-3 divide-y divide-(color:--ash-150)">
          {points.map((point, index) => (
            <li key={point.title} className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-3 py-3.5 first:pt-2 last:pb-0">
              <span className="mt-0.5 grid size-6 place-items-center rounded-full bg-(--ash-150) text-xs font-semibold text-(color:--ash-700) tabular-nums" aria-hidden="true">{index + 1}</span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-(color:--ink)">{point.title}</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-(color:--ash-700)">{point.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-4 text-sm text-(color:--muted)">{emptyText}</p>
      )}
    </section>
  );
}

/** Esqueleto de las dos columnas mientras carga o se genera el análisis (decorativo; el estado lo anuncia el texto). */
function AnalysisSkeleton() {
  return (
    <div aria-hidden="true" className="mt-6 grid gap-8 lg:grid-cols-2">
      {[0, 1].map((column) => (
        <div key={column} className="min-w-0 animate-pulse motion-reduce:animate-none">
          <div className="flex items-center gap-3">
            <span className="size-9 rounded-lg bg-(--ash-150)" />
            <span className="grid flex-1 gap-1.5"><span className="h-3 w-2/5 rounded bg-(--ash-150)" /><span className="h-2.5 w-3/5 rounded bg-(--ash-100)" /></span>
          </div>
          <div className="mt-5 grid gap-5">
            {[0, 1, 2].map((row) => (
              <div key={row} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-3">
                <span className="size-6 rounded-full bg-(--ash-150)" />
                <span className="grid gap-2"><span className="h-3 w-1/2 rounded bg-(--ash-150)" /><span className="h-2.5 w-full rounded bg-(--ash-100)" /><span className="h-2.5 w-4/5 rounded bg-(--ash-100)" /></span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

type Generated = Awaited<ReturnType<typeof requestJson<{ analysis: BusinessAnalysis }>>>;

// Una sola generación por negocio en esta pestaña: el doble montaje de React (strict mode), un remontaje o dos tarjetas comparten la misma
// promesa. Entre pestañas / instancias lo cubre el servidor (dedupe en memoria + ai_cache).
const generating = new Map<string, Promise<Generated>>();
function requestGeneration(path: string, regenerate: boolean): Promise<Generated> {
  const pending = generating.get(path);
  if (pending) return pending;
  const run = requestJson<{ analysis: BusinessAnalysis }>(path, { method: "POST", body: JSON.stringify({ regenerate }) });
  generating.set(path, run);
  void run.finally(() => generating.delete(path));
  return run;
}

/**
 * Análisis IA del negocio activo: diferenciales para su ICP y puntos fuertes. Si el negocio no tiene uno, se genera solo al entrar.
 * "¿Los datos están mal?" abre la ficha del negocio (PATCH /api/businesses/<id>); si cambió algo que lee el análisis, se regenera al guardar.
 */
export function BusinessAnalysisCard({ business, onBusinessSaved }: { business: Business; onBusinessSaved: (business: Business) => void }) {
  const businessId = business.id;
  const businessName = business.name;
  const t = useTranslations("Workspace.campaigns");
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const [analysis, setAnalysis] = useState<BusinessAnalysis | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [editing, setEditing] = useState(false);
  const request = useRef(0);
  const forced = useRef(false); // el último intento pedía regenerar: Reintentar repite lo mismo
  const path = `/api/businesses/${encodeURIComponent(businessId)}/analysis`;

  // Genera (o regenera) y publica el resultado; la respuesta de una carga anterior o de otro negocio se descarta.
  const generate = useCallback(async (regenerate: boolean, current: number) => {
    setBusy(true);
    setGenerateError("");
    forced.current = regenerate;
    const result = await requestGeneration(path, regenerate);
    if (current !== request.current) return;
    setBusy(false);
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setGenerateError(errorMessage(result.error, result.status, t("errAnalysisGenerate")));
    }
    setAnalysis(result.data.analysis);
  }, [errorMessage, path, router, t]);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoaded(false);
    setLoadError("");
    setGenerateError("");
    setBusy(false);
    const result = await requestJson<{ analysis: BusinessAnalysis | null }>(path);
    if (current !== request.current) return;
    if (!result.ok && result.status === 401) return router.replace("/");
    if (!result.ok) {
      setLoadError(errorMessage(result.error, result.status, t("errAnalysisLoad")));
      return setLoaded(true);
    }
    setAnalysis(result.data.analysis ?? null);
    setLoaded(true);
    if (!result.data.analysis) await generate(false, current); // sin análisis guardado: se genera solo
  }, [errorMessage, generate, path, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const retry = () => { if (!busy) void generate(forced.current, ++request.current); };
  // La ficha ya se guardó: se publica en la vista y, solo si cambió algo que lee el análisis, se regenera (tope 10/h del servidor).
  const saved = (next: Business) => {
    setEditing(false);
    onBusinessSaved(next);
    window.dispatchEvent(new Event(ACTIVE_BUSINESS_EVENT));
    if (analysisInputsChanged(business, next) && !busy) void generate(true, ++request.current);
  };
  const canEdit = business.role !== "seller"; // el servidor exige business_config (dueño y admin); el vendedor solo lee

  const generatedAt = analysis?.generatedAt ? new Date(analysis.generatedAt) : null;
  const busyLabel = t("analysisGenerating");

  const hasDate = generatedAt && !Number.isNaN(generatedAt.getTime());
  const working = !loadError && (!loaded || (!analysis && busy));

  return (
    <section aria-labelledby="business-analysis-title" aria-busy={busy || !loaded} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-2xl">
          <h2 id="business-analysis-title" className="text-base font-semibold tracking-tight">{t("analysisTitle", { name: businessName })}</h2>
          <p className="mt-1 text-sm text-(color:--muted)">{t("analysisIntro")}</p>
        </div>
        {analysis ? (
          <div className="flex shrink-0 items-center gap-3">
            {hasDate ? <p className="text-xs text-(color:--muted)">{t("analysisUpdated", { date: format.dateTime(generatedAt, { dateStyle: "medium" }) })}</p> : null}
            {busy ? (
              <p role="status" className="inline-flex items-center gap-1.5 text-xs font-medium text-(color:--ash-700)">
                <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{busyLabel}
              </p>
            ) : null}
            {canEdit ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(true)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-(color:--line) px-3 text-[13px] font-semibold text-(color:--ash-800) hover:bg-(--ash-50) disabled:cursor-wait disabled:opacity-70 ${FOCUS}`}
              >
                <PencilLine size={15} aria-hidden="true" />{t("analysisWrongData")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {generateError ? <div className="mt-4"><ErrorBanner message={generateError} onRetry={retry} /></div> : null}
      {loadError ? <div className="mt-4"><ErrorBanner message={loadError} onRetry={() => void load()} /></div> : null}
      {working ? (
        <>
          <p role="status" className="mt-5 flex items-center gap-2 text-sm text-(color:--muted)">
            <Loader2 size={16} className="animate-spin text-(color:--ink) motion-reduce:animate-none" aria-hidden="true" />{loaded ? busyLabel : t("analysisLoading")}
          </p>
          <AnalysisSkeleton />
        </>
      ) : null}

      {analysis ? (
        <div className={`mt-6 grid gap-8 lg:grid-cols-2 lg:gap-0 ${busy ? "opacity-60" : ""}`}>
          <div className="min-w-0 lg:pr-8">
            <PointsBlock Icon={Swords} title={t("analysisDifferentials")} hint={t("analysisDifferentialsHint")} points={analysis.differentials} emptyText={t("analysisNone")} />
          </div>
          <div className="min-w-0 lg:border-l lg:border-(color:--ash-150) lg:pl-8">
            <PointsBlock Icon={ShieldCheck} title={t("analysisStrengths")} hint={t("analysisStrengthsHint")} points={analysis.strengths} emptyText={t("analysisNone")} />
          </div>
        </div>
      ) : null}
      {editing ? <BusinessEditDialog business={business} note={t("analysisEditNote")} onClose={() => setEditing(false)} onSaved={saved} /> : null}
    </section>
  );
}
