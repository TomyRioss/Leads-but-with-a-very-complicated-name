// Comparación de una métrica contra una base (semana anterior o promedio de 4 semanas). Puro, sin imports.
export type Comparison =
  | { kind: "empty"; reason: "noBaseline" | "noCurrent" }
  | { kind: "same" }
  | { kind: "change"; direction: "up" | "down"; diff: number; /** Cambio relativo a la base; null si la base es 0. */ relative: number | null; good: boolean };

/**
 * `good` invierte el color cuando bajar es mejor (`lowerIsBetter`: tiempo de respuesta, seguimientos vencidos).
 * Sin base no hay comparación; con base pero sin valor actual el estado vacío lo dice aparte.
 */
export function compareValues(value: number | null, baseline: number | null, lowerIsBetter = false): Comparison {
  if (baseline === null) return { kind: "empty", reason: "noBaseline" };
  if (value === null) return { kind: "empty", reason: "noCurrent" };
  const diff = value - baseline;
  if (Math.abs(diff) < 1e-9) return { kind: "same" };
  return { kind: "change", direction: diff > 0 ? "up" : "down", diff, relative: baseline > 0 ? diff / baseline : null, good: lowerIsBetter ? diff < 0 : diff > 0 };
}

/** Cambio entre dos valores categóricos (mejor canal / mejor horario). */
export function compareBest<T>(current: T | null, previous: T | null): "noCurrent" | "noPrevious" | "same" | "changed" {
  if (current === null) return "noCurrent";
  if (previous === null) return "noPrevious";
  return current === previous ? "same" : "changed";
}
