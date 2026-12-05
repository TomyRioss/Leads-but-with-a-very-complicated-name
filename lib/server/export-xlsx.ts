import writeExcelFile from "write-excel-file/node";
import type { SheetData } from "write-excel-file/node";
import type { ExportTable } from "@/lib/server/export-rows";

/** XLSX of an export table (same columns as the CSV and MCP export: LEAD_EXPORT_COLUMN_KEYS). */
export async function buildLeadsXlsx({ columns, rows }: ExportTable): Promise<Buffer> {
  const sheetData: SheetData = [
    columns.map((column) => ({ value: column.label, fontWeight: "bold" as const })),
    ...rows,
  ];
  const workbook = await writeExcelFile(sheetData, {
    sheet: "Leads",
    orientation: "landscape",
    stickyRowsCount: 1,
    columns: columns.map((column) => ({
      width: column.key === "name" ? 32 : column.key === "pain_points" ? 48 : column.key === "review_count" ? 12 : 24,
    })),
  }).toBuffer();
  return Buffer.from(workbook);
}
