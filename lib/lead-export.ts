import type { Lead } from "./types";

/** Única definición de las columnas de toda exportación de leads (CSV, Excel y MCP export_leads), en este orden. */
export const LEAD_EXPORT_COLUMN_KEYS = ["name", "phone", "email", "review_count", "website", "category", "pain_points"] as const;
export type LeadExportColumnKey = (typeof LEAD_EXPORT_COLUMN_KEYS)[number];

export type LeadExportTable = { columns: { key: LeadExportColumnKey; label: string }[]; rows: string[][] };

/** Dolores: las etiquetas del análisis unidas con "; "; sin etiquetas, el texto guardado en el lead. */
export function leadExportPainText(lead: Pick<Lead, "pain_points" | "pain_points_detail">): string {
  const tags = (lead.pain_points_detail?.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
  return tags.length ? tags.join("; ") : (lead.pain_points ?? "").replace(/\s*[\r\n]+\s*/g, "; ").trim();
}

/**
 * RFC 4180 CSV with a UTF-8 BOM so spreadsheet apps keep accents. Cells a spreadsheet would run as a formula
 * (= @ tab CR, or + / - not followed by a plain phone number) get a leading apostrophe.
 */
export function toCsv(table: { columns: { label: string }[]; rows: string[][] }) {
  const cell = (value: string) => {
    let text = value ?? "";
    if (/^[=@\t\r]/.test(text) || /^[+-](?![\d\s().-]+$)/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [table.columns.map((column) => cell(column.label)), ...table.rows.map((row) => row.map(cell))].map((line) => line.join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
