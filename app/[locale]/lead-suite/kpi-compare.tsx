"use client";

import { useFormatter, useTranslations } from "next-intl";
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, Minus } from "lucide-react";
import type { Delta } from "@/lib/server/lead-suite-insights";
import { compareBest, compareValues } from "@/lib/lead-suite-compare";

type DeltaKind = "percent" | "number" | "hours";

/** Variación de una métrica contra una base (semana anterior o promedio). Verde = mejora; con `lowerIsBetter` el color se invierte. */
export function DeltaBadge({ delta, kind, lowerIsBetter, label, relative, noBaseline = "noPrevious" }: {
  delta: Delta;
  kind: DeltaKind;
  lowerIsBetter?: boolean;
  /** Texto de la base, ej. "vs sem. anterior". */
  label?: string;
  /** Muestra el cambio como % de la base (si la base es 0 cae al cambio absoluto; las tasas siempre van en puntos). */
  relative?: boolean;
  /** Mensaje cuando no hay base. */
  noBaseline?: "noPrevious" | "noAverage";
}) {
  const t = useTranslations("leadSuite.metrics");
  const format = useFormatter();
  const result = compareValues(delta.value, delta.previous, lowerIsBetter);
  if (result.kind === "empty") return <span className="lsm-delta is-flat">{t(result.reason === "noCurrent" ? "noCurrent" : noBaseline)}</span>;
  const line = (value: string) => (label ? t("changeLine", { label, value }) : value);
  if (result.kind === "same") return <span className="lsm-delta is-flat"><Minus size={12} aria-hidden />{line(t("sameShort"))}</span>;
  const signed = { signDisplay: "exceptZero", maximumFractionDigits: 1 } as const;
  const amount = relative && kind !== "percent" && result.relative !== null
    ? format.number(result.relative, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0 })
    : kind === "percent" ? t("points", { value: format.number(result.diff * 100, signed) })
      : kind === "hours" ? t("hoursShort", { value: format.number(result.diff, signed) }) : format.number(result.diff, signed);
  const Icon = result.direction === "up" ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`lsm-delta ${result.good ? "is-good" : "is-bad"}`}>
      <Icon size={12} aria-hidden />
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
  return (
    <>
      {thisWeek !== undefined && <span className="lsm-kpi-note">{t("weekNow", { value: thisWeek })}</span>}
      <DeltaBadge delta={{ value: current, previous }} kind={kind} lowerIsBetter={lowerIsBetter} label={t("vsPrevWeek")} />
      <DeltaBadge delta={{ value: current, previous: average }} kind={kind} lowerIsBetter={lowerIsBetter} label={t("vsAverage")} relative noBaseline="noAverage" />
    </>
  );
}

/** Mejor canal / mejor horario de esta semana y si cambió respecto a la semana anterior. */
export function BestChange<T extends string | number>({ current, previous, label }: { current: T | null; previous: T | null; label: (value: T) => string }) {
  const t = useTranslations("leadSuite.metrics");
  const status = compareBest(current, previous);
  const text = status === "changed" ? t("bestBefore", { value: label(previous as T) })
    : status === "same" ? t("bestSame") : t(status === "noCurrent" ? "bestNoCurrent" : "bestNoPrevious");
  const Icon = status === "changed" ? ArrowLeftRight : status === "same" ? Minus : null;
  return (
    <>
      {current !== null && <span className="lsm-kpi-note">{t("weekNow", { value: label(current) })}</span>}
      <span className="lsm-delta is-flat">{Icon && <Icon size={12} aria-hidden />}{text}</span>
    </>
  );
}
