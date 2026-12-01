import { decimalHours, type Report } from "@/lib/reports";
import { finishDayLabel, shiftField } from "@/lib/timesheets";
import { Temporal } from "@js-temporal/polyfill";
import { WeekendHoursHelp } from "@/components/weekend-hours-help";

function reportDate(value: string) {
  return Temporal.PlainDate.from(value).toLocaleString("en-AU", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).replace(",", "");
}

export function ReportPreview({
  report,
  path,
  exportControls,
}: {
  report: Report;
  path: string;
  exportControls?: React.ReactNode;
}) {
  const { filters, hours, completed, pending, open, people } = report;
  const longSessions = people.flatMap(p => p.sessions.filter(s => Date.parse(s.clockOut) - Date.parse(s.clockIn) >= 86400000).map(s => ({ ...s, name: p.staff.display_name })));
  // Pin relative presets to the preview's resolved dates even if Monday passes before download.
  const query = new URLSearchParams({
    period: "custom",
    start: filters.first,
    end: filters.last,
  });
  for (const id of filters.ids) query.append("employee", id);
  const download = path + "/export?" + query;
  const metrics = [
    ["Total hours", decimalHours(hours.total)],
    ["Weekday hours", decimalHours(hours.weekday)],
    ["Weekend hours", decimalHours(hours.saturday + hours.sunday)],
  ];
  return (
    <>
      <header className="report-heading">
        <div>
          <h2>
            {reportDate(filters.first)} - {reportDate(filters.last)}
          </h2>
          <small>{filters.zone} · Decimal hours</small>
        </div>
        {exportControls ?? <div className="account">
          <a className="button" href={download + "&format=xlsx"}>
            Export Excel
          </a>
          <a className="quiet-link" href={download + "&format=detail"}>
            Work sessions CSV
          </a>
          <a className="quiet-link" href={download + "&format=summary"}>
            Employee summary CSV
          </a>
        </div>}
      </header>
      {pending > 0 && (
        <p className="report-warning" role="status">
          {pending} completed {pending === 1 ? "session is" : "sessions are"}{" "}
          pending review and included in these totals.
        </p>
      )}
      {open > 0 && (
        <p className="report-warning" role="status">
          {open} {open === 1 ? "session is" : "sessions are"} still open and excluded from these totals.
        </p>
      )}
      {report.missingClockOuts.length > 0 && <div className="report-warning" role="status">
        <strong>Missing clock-outs need attention</strong>
        <p>These sessions have been open for over 24 hours, including sessions from earlier periods. They contribute no payroll hours until corrected.</p>
        <ul>{report.missingClockOuts.map(s => <li key={s.id}>
          {s.name} · Started {shiftField(s.started_at, filters.zone).replace("T", " ")}{" · "}
          <a className="employee-link" href={path.replace(/\/reports$/, "") + "?session=" + s.id}>Correct session</a>
        </li>)}</ul>
      </div>}
      {longSessions.length > 0 && <div className="report-warning" role="status">
        <strong>Check sessions lasting 24 hours or longer before payroll</strong>
        <p>These completed sessions are included in totals. Check for a missed clock-out.</p>
        <ul>{longSessions.map(s => <li key={s.id}>{s.name} · {s.day}{" · "}
          <a className="employee-link" href={path.replace(/\/reports$/, "") + "?week=" + s.day + "&session=" + s.id}>Check session</a>
        </li>)}</ul>
      </div>}
      <div className="metrics report-metrics">
        {metrics.map(([label, value], i) => (
          <div className={"metric" + (i === 0 ? " primary" : "")} key={label}>
            <div className="report-metric-label">
              <span>{label}</span>
              {label === "Weekend hours" && (
                <WeekendHoursHelp saturday={decimalHours(hours.saturday)} sunday={decimalHours(hours.sunday)} />
              )}
            </div>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <section className="panel">
        <div className="section-head">
          <h2>Employee breakdown</h2>
        </div>
        {!completed && (
          <p className="empty">
            No completed sessions for this period and employee selection.
          </p>
        )}
        {people.map((p) => (
          <details className="report-person" key={p.staff.id}>
            <summary>
              <span className="person">
                {p.staff.display_name}
                {!p.staff.active && " (inactive)"}
              </span>
              <span>
                Weekday <b>{decimalHours(p.hours.weekday)}</b>
              </span>
              <span>
                Saturday <b>{decimalHours(p.hours.saturday)}</b>
              </span>
              <span>
                Sunday <b>{decimalHours(p.hours.sunday)}</b>
              </span>
              <span>
                Total <b>{decimalHours(p.hours.total)}</b>
              </span>
            </summary>
            {p.sessions.length ? (
              <div className="table-scroll">
                <table aria-label={p.staff.display_name + " sessions"}>
                  <thead>
                    <tr>
                      {[
                        "Work date",
                        "Clock in",
                        "Clock out",
                        "Hours in period",
                        "Review status",
                        "Note",
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.sessions.map((s) => (
                      <tr key={s.id}>
                        <td>{s.day}</td>
                        <td>{s.clockIn.slice(11, 16)}</td>
                        <td>{s.clockOut.slice(11, 16)}{" "}
                          {finishDayLabel(s.clockIn, s.clockOut, filters.zone) && <span className="status pending" style={{ display: "inline-flex" }}>{finishDayLabel(s.clockIn, s.clockOut, filters.zone)}</span>}
                        </td>
                        <td>{decimalHours(s.hours.total)}</td>
                        <td>
                          <span
                            className={
                              "status " +
                              (s.review === "Pending" ? "pending" : "reviewed")
                            }
                          >
                            {s.review}
                          </span>
                        </td>
                        <td>{s.note || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">No completed sessions.</p>
            )}
          </details>
        ))}
      </section>
    </>
  );
}
