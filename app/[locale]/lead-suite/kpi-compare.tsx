"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, Minus } from "lucide-react";
import type { Delta } from "@/lib/server/lead-suite-insights";
import { compareBest, compareValues } from "@/lib/lead-suite-compare";

type DeltaKind = "percent" | "number" | "hours";

/** Texto corto en móvil y completo desde `sm`; el texto completo queda en `title` para quien ve la versión corta. */
function Responsive({ long, short }: { long: string; short: string }) {
  return (
    <>
      <span className="sm:hidden" title={long}>{short}</span>
      <span className="hidden sm:inline">{long}</span>
    </>
  );
}

const PILL = "whitespace-nowrap max-w-full overflow-hidden";

/** Variación de una métrica contra una base (semana anterior o promedio). Verde = mejora; con `lowerIsBetter` el color se invierte. */
export function DeltaBadge({ delta, kind, lowerIsBetter, label, relative, noBaseline = "noPrevious" }: {
  delta: Delta;
  kind: DeltaKind;
  lowerIsBetter?: boolean;
  /** Texto de la base, ej. "vs sem. anterior", con su versión corta para móvil. */
  label?: { long: string; short: string };
  /** Muestra el cambio como % de la base (si la base es 0 cae al cambio absoluto; las tasas siempre van en puntos). */
  relative?: boolean;
  /** Mensaje cuando no hay base. */
  noBaseline?: "noPrevious" | "noAverage";
}) {
  const t = useTranslations("leadSuite.metrics");
  const format = useFormatter();
  const result = compareValues(delta.value, delta.previous, lowerIsBetter);
  if (result.kind === "empty") {
    const key = result.reason === "noCurrent" ? "noCurrent" : noBaseline;
    return <span className={`lsm-delta is-flat ${PILL}`}><Responsive long={t(key)} short={t(`${key}Short`)} /></span>;
  }
  const line = (value: string) => (label
    ? <Responsive long={t("changeLine", { label: label.long, value })} short={t("changeLineShort", { label: label.short, value })} />
    : value);
  if (result.kind === "same") return <span className={`lsm-delta is-flat ${PILL}`}><Minus size={12} aria-hidden className="shrink-0" />{line(t("sameShort"))}</span>;
  const signed = { signDisplay: "exceptZero", maximumFractionDigits: 1 } as const;
  const amount = relative && kind !== "percent" && result.relative !== null
    ? format.number(result.relative, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 })
    : kind === "percent" ? t("points", { value: format.number(result.diff * 100, signed) })
      : kind === "hours" ? t("hoursShort", { value: format.number(result.diff, signed) }) : format.number(result.diff, signed);
  const Icon = result.direction === "up" ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`lsm-delta ${result.good ? "is-good" : "is-bad"} ${PILL}`}>
      <Icon size={12} aria-hidden className="shrink-0" />
      <span className="ls-sr">{result.direction === "up" ? t("up") : t("down")} </span>{line(amount)}
    </span>
  );
}

/** Semana actual contra la anterior y contra el promedio de las 4 semanas previas (dos badges). */
export function WeeklyDeltas({ current, previous, average, kind, lowerIsBetter, thisWeek }: {
  current: number | null;
  previous: number | null;
  average: number | null;
  kind: DeltaKind;
  lowerIsBetter?: boolean;
  /** Valor de esta semana ya formateado; la cifra grande de la tarjeta es del rango elegido. */
  thisWeek?: string;
}) {
  const t = useTranslations("leadSuite.metrics");
  const vsPrev = compareValues(current, previous, lowerIsBetter);
  const vsAvg = compareValues(current, average, lowerIsBetter);
  // Con las dos comparaciones vacías por el mismo motivo se muestra un solo badge en vez de dos iguales.
  const merged = vsPrev.kind === "empty" && vsAvg.kind === "empty" && vsPrev.reason === vsAvg.reason ? (vsPrev.reason === "noCurrent" ? "noCurrent" : "noHistory") : null;
  return (
    <>
      {thisWeek !== undefined && <span className="lsm-kpi-note">{t("weekNow", { value: thisWeek })}</span>}
      {merged ? (
        <span className={`lsm-delta is-flat ${PILL}`}><Responsive long={t(merged)} short={t(`${merged}Short`)} /></span>
      ) : (
        <>
          <DeltaBadge delta={{ value: current, previous }} kind={kind} lowerIsBetter={lowerIsBetter} label={{ long: t("vsPrevWeek"), short: t("vsPrevWeekShort") }} />
          <DeltaBadge delta={{ value: current, previous: average }} kind={kind} lowerIsBetter={lowerIsBetter} label={{ long: t("vsAverage"), short: t("vsAverageShort") }} relative noBaseline="noAverage" />
        </>
      )}
    </>
  );
}

/** Mejor canal / mejor horario de esta semana y si cambió respecto a la semana anterior. */
export function BestChange<T extends string | number>({ current, previous, label }: { current: T | null; previous: T | null; label: (value: T) => string }) {
  const t = useTranslations("leadSuite.metrics");
  const status = compareBest(current, previous);
  const key = status === "changed" ? "bestBefore" : status === "same" ? "bestSame" : status === "noCurrent" ? "bestNoCurrent" : "bestNoPrevious";
  const values = status === "changed" ? { value: label(previous as T) } : undefined;
  const text = <Responsive long={t(key, values)} short={t(`${key}Short`, values)} />;
  const Icon = status === "changed" ? ArrowLeftRight : status === "same" ? Minus : null;
  return (
    <>
      {current !== null && <span className="lsm-kpi-note">{t("weekNow", { value: label(current) })}</span>}
      <span className={`lsm-delta is-flat ${PILL}`}>{Icon && <Icon size={12} aria-hidden className="shrink-0" />}{text}</span>
    </>
  );
}
