"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChartColumn, ChartColumnStacked, ChartLine, ChartPie, type LucideIcon } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CARD, FOCUS } from "@/app/workspace/workspace-ui";

// Gráfico con selector de tipo (barras, torta, líneas). Recharts ya está adoptado en el proyecto (lead-suite, owner); colores de la paleta compartida.

export type ChartKind = "bar" | "stack" | "pie" | "line";
/** `color` fija el color de la serie (por entidad, no por posición); sin él se usa la paleta por defecto. */
export type ChartSeries = { key: string; label: string; color?: string };
export type ChartRow = { name: string } & Record<string, number | string>;

const KINDS: { kind: ChartKind; Icon: LucideIcon }[] = [{ kind: "bar", Icon: ChartColumn }, { kind: "stack", Icon: ChartColumnStacked }, { kind: "pie", Icon: ChartPie }, { kind: "line", Icon: ChartLine }];
const DEFAULT_KINDS: ChartKind[] = ["bar", "pie", "line"];
const SERIES_COLORS = ["var(--lime-dark)", "var(--ash-800)", "var(--ash-500)", "var(--lime)", "var(--ash-300)"];
const PIE_COLORS = ["var(--lime-dark)", "var(--ash-800)", "var(--lime)", "var(--ash-500)", "var(--ash-300)", "var(--ash-600)", "var(--ash-200)", "var(--ash-700)", "var(--ash-400)", "var(--ash-150)"];
const AXIS_TICK = { fill: "var(--ash-600)", fontSize: 11 };
const TOOLTIP_STYLE = { background: "var(--paper)", border: "1px solid var(--line)", borderRadius: 8, color: "var(--ink)", fontSize: 12 };
const HEIGHT = 260;

type Props = {
  title: string;
  hint?: string;
  rows: ChartRow[];
  series: ChartSeries[];
  /** "rows": una porción por fila (usa la primera serie). "series": una porción por serie con su total. */
  pieBy?: "rows" | "series";
  defaultKind?: ChartKind;
  /** Opciones del selector (por defecto Barras, Torta, Líneas). */
  kinds?: ChartKind[];
  /** Rota las etiquetas del eje X para que nombres largos no se solapen. */
  rotateX?: boolean;
  /** Líneas rectas entre categorías discretas (la curva suave sugiere valores intermedios que no existen). */
  straight?: boolean;
  format: (value: number) => string;
  control?: ReactNode;
  footer?: ReactNode;
};

export function MetricChart({ title, hint, rows, series, pieBy = "rows", defaultKind = "bar", kinds = DEFAULT_KINDS, rotateX = false, straight = false, format, control, footer }: Props) {
  const t = useTranslations("Teams.metrics.chart");
  const uid = useId();
  const [kind, setKind] = useState<ChartKind>(defaultKind);
  const pieData = pieBy === "series"
    ? series.map((item) => ({ name: item.label, value: rows.reduce((sum, row) => sum + Number(row[item.key] ?? 0), 0) }))
    : rows.map((row) => ({ name: row.name, value: Number(row[series[0]?.key ?? ""] ?? 0) }));
  const hasData = pieBy === "series" || kind !== "pie" ? rows.some((row) => series.some((item) => Number(row[item.key] ?? 0) > 0)) : pieData.some((item) => item.value > 0);
  const label = (name: unknown) => String(series.find((item) => item.key === name)?.label ?? name);
  const seriesColor = (item: ChartSeries, index: number) => item.color ?? SERIES_COLORS[index % SERIES_COLORS.length];
  const xAxisProps = rotateX ? { angle: -35, textAnchor: "end" as const, height: 64, interval: 0 as const } : { interval: rows.length > 12 ? ("preserveStartEnd" as const) : (0 as const) };
  const tooltipFormat = (value: unknown, name: unknown): [string, string] => [format(Number(value)), label(name)];

  return (
    <section aria-labelledby={`${uid}-title`} className={`${CARD} min-w-0`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${uid}-title`} className="text-base font-bold tracking-tight">{title}</h3>
          {hint ? <p className="mt-0.5 text-sm text-(color:--muted)">{hint}</p> : null}
        </div>
        <div role="radiogroup" aria-label={`${t("kindLabel")}: ${title}`} className="inline-flex shrink-0 rounded-lg border border-(color:--line) bg-(--ash-50) p-0.5">
          {KINDS.filter((item) => kinds.includes(item.kind)).map(({ kind: option, Icon }) => (
            <button key={option} type="button" role="radio" aria-checked={kind === option} onClick={() => setKind(option)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold ${FOCUS} ${kind === option ? "bg-(--lime) text-(color:--ink)" : "text-(color:--muted) hover:text-(color:--ink)"}`}>
              <Icon size={14} aria-hidden="true" />{t(option)}
            </button>
          ))}
        </div>
      </div>
      {control ? <div className="mb-3">{control}</div> : null}
      {!hasData ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-(color:--ash-300) bg-(--ash-50) text-sm text-(color:--muted)" style={{ height: HEIGHT }}>{t("noData")}</p>
      ) : (
        <div role="img" aria-label={title} style={{ height: HEIGHT }} data-chart-kind={kind}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "pie" ? (
              <PieChart>
                <Pie data={pieData.filter((item) => item.value > 0)} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" paddingAngle={1} stroke="var(--paper)" isAnimationActive={false}>
                  {pieData.filter((item) => item.value > 0).map((item, index) => <Cell key={item.name} fill={PIE_COLORS[index % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => format(Number(value))} />
                <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-(color:--ink)">{String(value)}</span>} />
              </PieChart>
            ) : kind === "line" ? (
              <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--ash-200)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--ash-300)" }} {...xAxisProps} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(value) => format(Number(value))} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={tooltipFormat} />
                {series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-(color:--ink)">{label(value)}</span>} /> : null}
                {series.map((item, index) => <Line key={item.key} type={straight ? "linear" : "monotone"} dataKey={item.key} stroke={seriesColor(item, index)} strokeWidth={2.5} dot={rows.length <= 12 ? { r: 4, strokeWidth: 2, stroke: "var(--paper)", fill: seriesColor(item, index) } : false} isAnimationActive={false} />)}
              </LineChart>
            ) : (
              <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }} barGap={2}>
                <CartesianGrid stroke="var(--ash-200)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--ash-300)" }} {...xAxisProps} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(value) => format(Number(value))} />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--ash-100)" }} formatter={tooltipFormat} />
                {series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span className="text-(color:--ink)">{label(value)}</span>} /> : null}
                {kind === "stack"
                  ? series.map((item, index) => <Bar key={item.key} dataKey={item.key} stackId="stack" fill={seriesColor(item, index)} stroke="var(--paper)" strokeWidth={2} radius={index === series.length - 1 ? [4, 4, 0, 0] : 0} maxBarSize={56} isAnimationActive={false} />)
                  : series.map((item, index) => <Bar key={item.key} dataKey={item.key} fill={seriesColor(item, index)} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />)}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
      {footer}
    </section>
  );
}
