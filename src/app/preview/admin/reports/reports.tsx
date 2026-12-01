"use client";

import { useState } from "react";
import { ReportPreview } from "@/components/report-preview";
import { ReportFilters } from "@/components/report-filters";
import { WorkspaceShell } from "@/components/workspace-shell";
import { makeReport, reportFilters, type Report } from "@/lib/reports";
import { reportCsv } from "@/lib/report-export";
import { demoName, demoZone } from "@/lib/demo-workspace";
import { sampleWeek } from "@/lib/sample";
import { useDemo } from "../../demo-provider";

function Downloads({ report }: { report: Report }) {
  const [error, setError] = useState("");
  async function download(format: "xlsx" | "detail" | "summary") {
    try {
      let blob: Blob;
      if (format === "xlsx") {
        const [{ default: write }, { reportSheets, workbookOptions }] = await Promise.all([
          import("write-excel-file/browser"), import("@/lib/report-sheets"),
        ]);
        blob = await write(reportSheets(report, demoName, new Date()), workbookOptions).toBlob();
      } else blob = new Blob([reportCsv(report, format)], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `shiftbook-${report.filters.first}-${report.filters.last}-${format}.${format === "xlsx" ? "xlsx" : "csv"}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setError("");
    } catch { setError("Could not download the report. Try a smaller selection."); }
  }
  return <div className="account">
    <button className="button" onClick={() => download("xlsx")}>Export Excel</button>
    <button className="quiet-link" onClick={() => download("detail")}>Work sessions CSV</button>
    <button className="quiet-link" onClick={() => download("summary")}>Employee summary CSV</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function DemoReports({ query }: { query: string }) {
  const { staff, sessions, now } = useDemo();
  const path = "/preview/admin/reports";
  let filters = reportFilters(new URLSearchParams(), demoZone, sampleWeek);
  let report: Report | undefined, error = "";
  try {
    filters = reportFilters(new URLSearchParams(query), demoZone, sampleWeek);
    report = makeReport(filters, staff, sessions, now().getTime());
  } catch (issue) { error = issue instanceof Error ? issue.message : "Check the report filters."; }
  return <WorkspaceShell role="admin" base="/preview/admin" name={demoName} sample reports>
    <h1>Reports</h1>
    <ReportFilters key={query} path={path} staff={staff} {...filters}>
      {error && <p role="alert">{error}</p>}
      {report && <ReportPreview path={path} report={report} exportControls={<Downloads report={report} />} />}
    </ReportFilters>
  </WorkspaceShell>;
}
