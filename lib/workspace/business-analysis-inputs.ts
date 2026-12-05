import type { Business } from "@/lib/workspace/types";

/**
 * Campos de la ficha que alimentan el prompt del análisis (lib/server/workspace/business-analysis.ts runAnalysis).
 * buyerSearches no entra al prompt: editarlo no vuelve viejo el análisis. Los competidores y las campañas (ICP) no se editan desde la ficha.
 */
const norm = (value: string) => value.trim();

export function analysisInputsChanged(before: Business, after: Business): boolean {
  const text = (["name", "domain", "summary", "location", "headline"] as const).some((key) => norm(before[key]) !== norm(after[key]));
  if (text) return true;
  return before.valueProps.length !== after.valueProps.length || before.valueProps.some((item, index) => norm(item) !== norm(after.valueProps[index]));
}
