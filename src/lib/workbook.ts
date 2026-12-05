import type ExcelJS from "exceljs";

/** Unwraps exceljs' richer cell value shapes (formula result, rich text, hyperlink, Date) to a plain value. */
export function plainCell(value: ExcelJS.CellValue): unknown {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const v = value as unknown as Record<string, unknown>;
    if ("result" in v) return plainCell(v.result as ExcelJS.CellValue);
    if ("richText" in v && Array.isArray(v.richText)) return (v.richText as Array<{ text?: string }>).map((t) => t.text ?? "").join("");
    if ("text" in v) return v.text;
  }
  return value;
}
