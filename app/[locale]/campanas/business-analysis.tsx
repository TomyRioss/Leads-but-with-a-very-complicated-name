"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2, RefreshCw, ShieldCheck, Sparkles, Swords, type LucideProps } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import type { AnalysisPoint, BusinessAnalysis } from "@/lib/workspace/types";
import { ErrorBanner, LoadingState, PRIMARY_BUTTON, SECONDARY_BUTTON, requestJson, useErrorMessage } from "@/app/workspace/workspace-ui";

const CARD = "min-w-0 rounded-xl border border-(color:--line) bg-(--paper) p-5 sm:p-7";

function PointsBlock({ Icon, title, hint, points, emptyText }: { Icon: ComponentType<LucideProps>; title: string; hint: string; points: AnalysisPoint[]; emptyText: string }) {
  return (
    <section aria-label={title} className="min-w-0 rounded-lg bg-(--ash-50) p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--ash-150) text-(color:--ink)" aria-hidden="true"><Icon size={18} /></span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
          <p className="text-xs text-(color:--muted)">{hint}</p>
        </div>
      </div>
      {points.length ? (
        <ol aria-label={title} className="mt-4 space-y-3">
          {points.map((point) => (
            <li key={point.title} className="min-w-0 border-l-2 border-(color:--lime-dark) pl-3">
              <p className="text-sm font-semibold text-(color:--ink)">{point.title}</p>
              <p className="mt-0.5 text-sm leading-relaxed text-(color:--ash-700)">{point.detail}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-4 text-sm text-(color:--muted)">{emptyText}</p>
      )}
    </section>
  );
}

/** Análisis IA del negocio activo: diferenciales para su ICP y puntos fuertes. Se lee guardado; solo genera por pedido del usuario. */
export function BusinessAnalysisCard({ businessId, businessName }: { businessId: string; businessName: string }) {
  const t = useTranslations("Workspace.campaigns");
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const [analysis, setAnalysis] = useState<BusinessAnalysis | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const request = useRef(0);
  const path = `/api/businesses/${encodeURIComponent(businessId)}/analysis`;

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoaded(false);
    setLoadError("");
    const result = await requestJson<{ analysis: BusinessAnalysis | null }>(path);
    if (current !== request.current) return;
    if (!result.ok && result.status === 401) return router.replace("/");
    if (result.ok) setAnalysis(result.data.analysis ?? null);
    else setLoadError(errorMessage(result.error, result.status, t("errAnalysisLoad")));
    setLoaded(true);
  }, [errorMessage, path, router, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function generate(regenerate: boolean) {
    if (generating) return;
    setGenerating(true);
    setGenerateError("");
    const result = await requestJson<{ analysis: BusinessAnalysis }>(path, { method: "POST", body: JSON.stringify({ regenerate }) });
    setGenerating(false);
    if (!result.ok) {
      if (result.status === 401) return router.replace("/");
      return setGenerateError(errorMessage(result.error, result.status, t("errAnalysisGenerate")));
    }
    setAnalysis(result.data.analysis);
  }

  const generatedAt = analysis?.generatedAt ? new Date(analysis.generatedAt) : null;
  const busyLabel = generating ? t("analysisGenerating") : "";

  return (
    <section aria-labelledby="business-analysis-title" aria-busy={generating} className={`${CARD} mb-8`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="business-analysis-title" className="text-base font-semibold tracking-tight">{t("analysisTitle", { name: businessName })}</h2>
          <p className="mt-1 text-sm text-(color:--muted)">{t("analysisIntro")}</p>
          {generatedAt && !Number.isNaN(generatedAt.getTime()) ? (
            <p className="mt-1 text-xs text-(color:--muted)">{t("analysisUpdated", { date: format.dateTime(generatedAt, { dateStyle: "medium" }) })}</p>
          ) : null}
        </div>
        {analysis ? (
          <button type="button" className={SECONDARY_BUTTON} disabled={generating} onClick={() => void generate(true)}>
            {generating
              ? <><Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{busyLabel}</>
              : <><RefreshCw size={16} aria-hidden="true" />{t("analysisRegenerate")}</>}
          </button>
        ) : null}
      </div>

      {generateError ? <div className="mt-4"><ErrorBanner message={generateError} /></div> : null}
      {!loaded && !loadError ? <LoadingState label={t("analysisLoading")} /> : null}
      {loadError ? <div className="mt-4"><ErrorBanner message={loadError} onRetry={() => void load()} /></div> : null}

      {loaded && !loadError && !analysis ? (
        <div className="mt-5 flex flex-col items-start gap-4 rounded-lg bg-(--ash-50) p-5">
          <p className="max-w-prose text-sm text-(color:--ash-700)">{t("analysisEmpty")}</p>
          <button type="button" className={PRIMARY_BUTTON} disabled={generating} onClick={() => void generate(false)}>
            {generating
              ? <><Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{busyLabel}</>
              : <><Sparkles size={16} aria-hidden="true" />{t("analysisGenerate")}</>}
          </button>
        </div>
      ) : null}

      {analysis ? (
        <div className={`mt-5 grid gap-4 lg:grid-cols-2 ${generating ? "opacity-60" : ""}`}>
          <PointsBlock Icon={Swords} title={t("analysisDifferentials")} hint={t("analysisDifferentialsHint")} points={analysis.differentials} emptyText={t("analysisNone")} />
          <PointsBlock Icon={ShieldCheck} title={t("analysisStrengths")} hint={t("analysisStrengthsHint")} points={analysis.strengths} emptyText={t("analysisNone")} />
        </div>
      ) : null}
    </section>
  );
}
