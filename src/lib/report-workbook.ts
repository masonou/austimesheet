import writeExcelFile from "write-excel-file/node";
import { reportSheets, workbookOptions } from "./report-sheets.ts";
import { ReportInputError, type Report } from "./reports.ts";

export async function reportWorkbook(report: Report, business: string, generated: Date) {
  const sheets = reportSheets(report, business, generated);
  const buffer = await writeExcelFile(sheets, workbookOptions).toBuffer();
  if (buffer.length > 12 * 1024 * 1024)
    throw new ReportInputError(
      "Excel file exceeds 12 MiB. Choose fewer employees or a shorter period.",
    );
  return new Uint8Array(buffer);
}
