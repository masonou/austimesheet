"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { ReportPreview } from "@/components/report-preview";
import { ReportFilters } from "@/components/report-filters";
import { WorkspaceShell } from "@/components/workspace-shell";
import { makeReport, reportFilters, type Report } from "@/lib/reports";
import { demoZone } from "@/lib/demo-workspace";
import { sampleWeek } from "@/lib/sample";
import { useDemo } from "../../demo-provider";

function Downloads({ report }: { report: Report }) {
  const { venue } = useDemo();
  const [error, setError] = useState("");
  async function download() {
    try {
      const [{ default: write }, { reportSheets, workbookOptions }] = await Promise.all([
        import("write-excel-file/browser"), import("@/lib/report-sheets"),
      ]);
      const blob = await write(reportSheets(report, venue.name, new Date()), workbookOptions).toBlob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `shiftbook-${report.filters.first}-${report.filters.last}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      setError("");
    } catch { setError("Could not download the report. Try a smaller selection."); }
  }
  return <div className="account">
    <button type="button" className="button report-export" onClick={download}>
      <Download size={18} aria-hidden="true" />
      Export
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function DemoReports({ query }: { query: string }) {
  const { staff, sessions, now, venue } = useDemo();
  const path = "/preview/admin/reports";
  let filters = reportFilters(new URLSearchParams(), demoZone, sampleWeek);
  let report: Report | undefined, error = "";
  try {
    filters = reportFilters(new URLSearchParams(query), demoZone, sampleWeek);
    report = makeReport(filters, staff, sessions, now().getTime());
  } catch (issue) { error = issue instanceof Error ? issue.message : "Check the report filters."; }
  return <WorkspaceShell role="admin" base="/preview/admin" name={venue.name} sample reports>
    <ReportFilters key={query} path={path} staff={staff} {...filters}>
      {error && <p role="alert">{error}</p>}
      {report && <ReportPreview path={path} report={report} exportControls={<Downloads report={report} />} />}
    </ReportFilters>
  </WorkspaceShell>;
}
