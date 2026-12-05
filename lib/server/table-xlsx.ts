import writeExcelFile from "write-excel-file/node";
import type { SheetData } from "write-excel-file/node";

export type XlsxTable = { columns: readonly string[]; rows: readonly (readonly (string | number)[])[] };

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** XLSX of a generic table (same columns and rows as its CSV). Strings are written as text, never as formulas. */
export async function buildTableXlsx({ columns, rows }: XlsxTable, sheet: string): Promise<Buffer> {
  const sheetData: SheetData = [
    columns.map((column) => ({ value: column, fontWeight: "bold" as const })),
    ...rows.map((row) => row.map((value) => (typeof value === "number" ? { value } : { value: String(value ?? "") }))),
  ];
  const workbook = await writeExcelFile(sheetData, {
    sheet,
    stickyRowsCount: 1,
    columns: columns.map(() => ({ width: 24 })),
  }).toBuffer();
  return Buffer.from(workbook);
}
