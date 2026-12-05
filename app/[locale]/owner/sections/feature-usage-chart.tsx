"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { mutedText } from "../ui";

export type FeatureUsage = { id: string; count: number };
type ChartKind = "pie" | "donut" | "bars" | "list";
type Slice = { id: string; label: string; count: number; percent: number; color: string; members?: { label: string; count: number }[] };

const KINDS: ChartKind[] = ["pie", "donut", "bars", "list"];
const STORAGE_KEY = "leadta.owner.featureChart";
const TOP_SLICES = 7;
const AXIS_TICK = { fill: "var(--ash-600)", fontSize: 11 };
const TOOLTIP_STYLE = { background: "var(--paper)", border: "1px solid var(--line)", borderRadius: 8, color: "var(--ink)", fontSize: 12 };
// Orden por rango: lime primero, luego grises que alternan claro/oscuro para separar rebanadas vecinas. "Otros" siempre en ash-200.
const SLICE_COLORS = ["var(--lime-dark)", "var(--ash-800)", "var(--lime)", "var(--ash-600)", "var(--ash-300)", "var(--ash-500)", "var(--ash-950)"];
const OTHER_COLOR = "var(--ash-200)";
const segment = "min-h-9 cursor-pointer rounded-md border-0 px-3 text-xs! font-semibold! focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(color:--ash-950)";
const rankPill = "rounded-full px-2 py-0.5 text-[11px] font-bold";

// Funciones de la búsqueda de personas (eliminada): datos viejos que no deben aparecer.
export const isLegacyPeopleFeature = (id: string) => /^(ai\.)?people_/.test(id);

function readStoredKind(): ChartKind {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return KINDS.includes(stored as ChartKind) ? (stored as ChartKind) : "pie";
  } catch { return "pie"; }
}

type Labels = {
  title: string; kindLabel: string; kinds: Record<ChartKind, string>; mostUsed: string; leastUsed: string; other: string;
  otherMembers: (count: number) => string; uses: string; share: (percent: string) => string; legendLabel: string; total: string;
  featureSr: (feature: string, count: number) => string;
};

export function FeatureUsageChart({ features, featureLabel, formatNumber, labels }: {
  features: FeatureUsage[];
  featureLabel: (id: string) => string;
  formatNumber: (value: number) => string;
  labels: Labels;
}) {
  const [kind, setKind] = useState<ChartKind>(readStoredKind);
  const [active, setActive] = useState<string | null>(null);

  const rows = useMemo(() => features.filter((feature) => feature.count > 0 && !isLegacyPeopleFeature(feature.id))
    .map((feature) => ({ ...feature, label: featureLabel(feature.id) })).sort((a, b) => b.count - a.count), [features, featureLabel]);
  const total = useMemo(() => rows.reduce((sum, row) => sum + row.count, 0), [rows]);
  const percentFormat = useMemo(() => new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), []);
  const pct = (count: number) => (total > 0 ? (count / total) * 100 : 0);

  const slices = useMemo<Slice[]>(() => {
    const head = rows.length > TOP_SLICES + 1 ? rows.slice(0, TOP_SLICES) : rows;
    const tail = rows.length > TOP_SLICES + 1 ? rows.slice(TOP_SLICES) : [];
    const result: Slice[] = head.map((row, index) => ({ id: row.id, label: row.label, count: row.count, percent: total > 0 ? (row.count / total) * 100 : 0, color: SLICE_COLORS[index % SLICE_COLORS.length] }));
    if (tail.length > 0) {
      const count = tail.reduce((sum, row) => sum + row.count, 0);
      result.push({ id: "__other", label: labels.other, count, percent: total > 0 ? (count / total) * 100 : 0, color: OTHER_COLOR, members: tail.map((row) => ({ label: row.label, count: row.count })) });
    }
    return result;
  }, [rows, total, labels.other]);

  const choose = (next: ChartKind) => {
    setKind(next);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* sin storage: solo no se recuerda */ }
  };

  const most = rows[0];
  const least = rows.length > 1 ? rows[rows.length - 1] : undefined;
  const isCircular = kind === "pie" || kind === "donut";

  const renderTooltip = ({ active: isOpen, payload }: TooltipContentProps) => {
    const entry = isOpen ? (payload?.[0]?.payload as (Slice & { label: string }) | undefined) : undefined;
    if (!entry) return null;
    const count = entry.count;
    return (
      <div style={TOOLTIP_STYLE} className="max-w-[260px] px-2.5 py-2">
        <p className="m-0 font-semibold">{entry.label}</p>
        <p className="m-0 tabular-nums">{formatNumber(count)} {labels.uses} · {labels.share(percentFormat.format(pct(count)))}</p>
        {entry.members && (
          <ul className="m-0 mt-1.5 grid list-none gap-0.5 p-0 text-[11px] text-(color:--muted)">
            {entry.members.slice(0, 8).map((member) => <li className="flex justify-between gap-3" key={member.label}><span className="truncate">{member.label}</span><span className="tabular-nums">{formatNumber(member.count)}</span></li>)}
            {entry.members.length > 8 && <li>{labels.otherMembers(entry.members.length - 8)}</li>}
          </ul>
        )}
      </div>
    );
  };

  const legend = (
    <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0" aria-label={labels.legendLabel}>
      {slices.map((slice) => {
        const dim = active !== null && active !== slice.id;
        return (
          <li
            key={slice.id}
            onMouseEnter={() => setActive(slice.id)}
            onMouseLeave={() => setActive(null)}
            className={`grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-opacity ${active === slice.id ? "bg-(--ash-100)" : ""} ${dim ? "opacity-50" : ""}`}
          >
            <span className="size-3 rounded-[3px] border border-(color:--ash-300)" style={{ background: slice.color }} aria-hidden="true" />
            <span className="truncate font-medium" title={slice.label}>{slice.label}</span>
            <span className="text-right tabular-nums">{formatNumber(slice.count)}</span>
            <span className="w-12 text-right text-(color:--muted) tabular-nums">{labels.share(percentFormat.format(slice.percent))}</span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap gap-2 text-xs">
          {most && <span className="inline-flex items-center gap-1.5"><span className={`${rankPill} bg-(--lime) text-(color:--ink)`}>{labels.mostUsed}</span>{most.label} · {formatNumber(most.count)}</span>}
          {least && <span className="inline-flex items-center gap-1.5"><span className={`${rankPill} bg-(--ash-200) text-(color:--ash-800)`}>{labels.leastUsed}</span>{least.label} · {formatNumber(least.count)}</span>}
        </div>
        <div className="inline-flex gap-1 rounded-lg border border-(color:--ash-300) bg-(--paper) p-0.5" role="group" aria-label={labels.kindLabel}>
          {KINDS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => choose(value)}
              className={`${segment} ${kind === value ? "bg-(--lime) text-(color:--ink)" : "bg-transparent text-(color:--ash-800) hover:bg-(--ash-100)"}`}
            >
              {labels.kinds[value]}
            </button>
          ))}
        </div>
      </div>

      <ol className="sr-only">
        {rows.map((row) => <li key={row.id}>{labels.featureSr(row.label, row.count)}</li>)}
      </ol>

      {isCircular && (
        <div className="grid items-center gap-4 md:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]" data-testid="feature-chart-circular">
          <div className="relative mx-auto aspect-square w-full max-w-[300px]" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip content={renderTooltip} />
                <Pie
                  data={slices}
                  dataKey="count"
                  nameKey="label"
                  innerRadius={kind === "donut" ? "58%" : 0}
                  outerRadius="96%"
                  startAngle={90}
                  endAngle={-270}
                  stroke="var(--paper)"
                  strokeWidth={2}
                  isAnimationActive={false}
                  onMouseEnter={(_, index) => setActive(slices[index]?.id ?? null)}
                  onMouseLeave={() => setActive(null)}
                >
                  {slices.map((slice) => <Cell key={slice.id} fill={slice.color} fillOpacity={active !== null && active !== slice.id ? 0.45 : 1} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            {kind === "donut" && (
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <span className="text-[26px] leading-none font-[680] tracking-[-0.03em] tabular-nums">{formatNumber(total)}</span>
                <span className={`${mutedText} mt-1`}>{labels.total}</span>
              </div>
            )}
          </div>
          {legend}
        </div>
      )}

      {kind === "bars" && (
        <div aria-hidden="true">
          <ResponsiveContainer width="100%" height={rows.length * 30 + 16}>
            <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 48, bottom: 0, left: 0 }}>
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis type="category" dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} width={150} interval={0} />
              <Tooltip content={renderTooltip} cursor={{ fill: "var(--ash-100)" }} />
              <Bar dataKey="count" name={labels.uses} radius={[0, 6, 6, 0]} barSize={18} label={{ position: "right", fill: "var(--ash-600)", fontSize: 11 }}>
                {rows.map((row, index) => <Cell key={row.id} fill={index === 0 ? "var(--lime-dark)" : row.id.startsWith("ai.") ? "var(--ash-400)" : "var(--ash-700)"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {kind === "list" && (
        <ol className="m-0 grid list-none gap-2.5 p-0">
          {rows.map((row, index) => (
            <li className="grid gap-1" key={row.id}>
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-medium" title={row.label}>{row.label}</span>
                <span className="shrink-0 tabular-nums">{formatNumber(row.count)} <span className="text-(color:--muted)">· {labels.share(percentFormat.format(pct(row.count)))}</span></span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-(--ash-150)" aria-hidden="true">
                <div className={`h-full rounded-full ${index === 0 ? "bg-(--lime-dark)" : "bg-(--ash-600)"}`} style={{ width: `${Math.max(pct(row.count), 1)}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
