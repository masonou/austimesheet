"use client";

import { useState } from "react";
import styles from "./timesheet-board.module.css";
import { SessionDialog, sessionStatus } from "./session-dialog";
import Form from "next/form";
import { adminPath } from "./workspace-commands";
import Link from "next/link";
import { AddEmployee } from "./add-employee";
import { EmployeePicker } from "./employee-picker";
import {
  CalendarDays,
  CalendarRange,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Hourglass,
  Users,
} from "lucide-react";
import type { Role } from "@/lib/workspace";
import { searchEmployees } from "@/lib/employee-search";
import {
  dayLabel,
  elapsed,
  hours,
  weeklyHours,
  timeLabel,
  needsClockOut,
  finishDayLabel,
  type Session,
  type Staff,
  type Week,
} from "@/lib/timesheets";

export function StaffList({ staff, org }: { staff: Staff[]; org?: string }) {
  const [query, setQuery] = useState("");
  const active = staff.filter((person) => person.active);
  const archived = staff.filter((person) => !person.active);
  const activeMatches = searchEmployees(active, query);
  const archivedMatches = searchEmployees(archived, query);
  return (
    <>
      <section className="panel">
        <div className="section-head">
          <h2>Staff directory</h2>
          <span>
            {activeMatches.length !== active.length &&
              `${activeMatches.length} of `}
            {active.length} active{" "}
            {active.length === 1 ? "employee" : "employees"}
          </span>
          {org && <AddEmployee org={org} />}
        </div>
        {!!staff.length && (
          <div className="directory-search">
            <input
              type="search"
              className="employee-search"
              aria-label="Search employees"
              placeholder="Search employees"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
        {activeMatches.map((person) => (
          <DirectoryRow key={person.id} person={person} org={org} />
        ))}
        {!activeMatches.length && (
          <p className="directory-empty" role="status">
            {!staff.length
              ? "No employees yet."
              : query.trim()
                ? "No active employees match your search."
                : "No active employees."}
          </p>
        )}
        {archived.length > 0 && (
          <details className="directory-archive">
            <summary>
              Archived employees
              <span>
                {archivedMatches.length !== archived.length &&
                  `${archivedMatches.length} of `}
                {archived.length}
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </summary>
            {archivedMatches.map((person) => (
              <DirectoryRow key={person.id} person={person} org={org} />
            ))}
            {!archivedMatches.length && (
              <p className="directory-empty" role="status">
                No archived employees match your search.
              </p>
            )}
          </details>
        )}
      </section>
    </>
  );
}

function DirectoryRow({ person, org }: { person: Staff; org?: string }) {
  return (
    <div className="directory-row">
      {org ? (
        <Link
          className="employee-link"
          href={adminPath(org) + "?view=staff&person=" + person.id}
        >
          <Person name={person.display_name} />
        </Link>
      ) : (
        <Person name={person.display_name} />
      )}
      <span className={"status " + (person.active ? "reviewed" : "archived")}>
        {person.active ? "Active" : "Archived"}
      </span>
    </div>
  );
}

function TimesheetEmployeeFilter({
  base,
  week,
  staff,
  selected,
}: {
  base: string;
  week: string;
  staff: Staff[];
  selected: string;
}) {
  const [employee, setEmployee] = useState(selected);
  return (
    <Form className="filter" action={base}>
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="employee" value={employee} />
      <EmployeePicker
        label="Filter by employee"
        staff={staff}
        value={employee}
        onSelect={setEmployee}
        allowAll
      />
      <button>Filter</button>
    </Form>
  );
}

function Person({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("");
  return (
    <span className="person">
      <span className="avatar" aria-hidden="true">
        {initials}
      </span>
      {name}
    </span>
  );
}
function Status({ session }: { session: Session }) {
  return (
    <span
      className={
        "status " +
        (session.voided_at
          ? "archived"
          : session.reviewed_at
            ? "reviewed"
            : session.ended_at
              ? "pending"
              : styles.openSession)
      }
    >
      {session.reviewed_at ? <CheckCheck size={14} /> : <Hourglass size={13} />}
      {sessionStatus(session)}
    </span>
  );
}

export function TimesheetBoard({
  role,
  staff,
  sessions,
  week,
  zone,
  base,
  employee,
  org,
  sessionId,
  asOf,
  workingNow,
}: {
  role: Role;
  staff: Staff[];
  sessions: Session[];
  week: Week;
  zone: string;
  base: string;
  employee?: string;
  org?: string;
  sessionId?: string;
  asOf: number;
  workingNow: number;
}) {
  const [dialog, setDialog] = useState<Session | "new" | null>(
    () => sessions.find((s) => s.id === sessionId) ?? null,
  );
  const [notice, setNotice] = useState("");
  const admin = role === "admin";
  const activeStaff = staff.filter((person) => person.active);
  const filteredPerson = admin
    ? staff.find((person) => person.id === employee)
    : undefined;
  const selected = filteredPerson?.id ?? "";
  const activeSelection = filteredPerson?.active ? selected : "";
  const rows = selected
    ? sessions.filter((s) => s.employee_id === selected)
    : sessions;
  const totals = weeklyHours(rows, week, zone);
  const names = new Map(staff.map((p) => [p.id, p.display_name]));
  const missing = rows.filter((s) => needsClockOut(s, asOf));
  const weekUrl = (date: string) =>
    base +
    "?week=" +
    date +
    (selected ? "&employee=" + encodeURIComponent(selected) : "");
  const finishLabel = (s: Session) => {
    if (!s.ended_at)
      return s.voided_at
        ? "—"
        : needsClockOut(s, asOf)
          ? "Missing clock-out"
          : "Currently working";
    const endDay = finishDayLabel(s.started_at, s.ended_at, zone);
    return timeLabel(s.ended_at, zone) + (endDay ? " · " + endDay : "");
  };
  return (
    <>
      {!admin && (
        <p className="eyebrow">
          <span className="rule" />
          Employee workspace
        </p>
      )}
      <div className="week-strip">
        <div>
          <CalendarRange size={19} />
          <strong>{week.label}</strong>
        </div>
        <div className="week-controls">
          <Link aria-label="Previous week" href={weekUrl(week.previous)}>
            <ChevronLeft size={19} />
          </Link>
          <Link aria-label="Next week" href={weekUrl(week.next)}>
            <ChevronRight size={19} />
          </Link>
        </div>
      </div>
      <div className="metrics">
        <div className="metric primary">
          <span>
            <Clock3 />
            {admin ? "Weekly hours" : "Total hours"}
          </span>
          <strong>
            {hours(totals.total)}
          </strong>
          {!admin && <small>Completed time this week</small>}
        </div>
        <div className="metric">
          <span>
            {admin ? <Users /> : <CalendarDays />}
            {admin ? "Working now" : "Weekday hours"}
          </span>
          <strong>
            {admin ? workingNow : hours(totals.weekday)}
          </strong>
          {!admin && <small>Monday to Friday</small>}
        </div>
        <div className="metric">
          <span>
            {admin ? <Hourglass /> : <CalendarRange />}
            {admin ? "Pending review" : "Weekend hours"}
          </span>
          <strong>
            {
              admin
                ? rows.filter((s) => !s.reviewed_at && s.ended_at && !s.voided_at).length
                : hours(totals.weekend)
            }
          </strong>
          {!admin && <small>Saturday and Sunday</small>}
        </div>
      </div>
      {notice && (
        <p role="status" className="shift-notice">
          {notice}
        </p>
      )}
      {missing.length > 0 && (
        <div className="report-warning" role="status">
          <strong>
            {missing.length} missing{" "}
            {missing.length === 1 ? "clock-out" : "clock-outs"} · Open over 24
            hours
          </strong>
          <p>
            Open sessions contribute no payroll hours.{" "}
            {admin
              ? "Check the actual finish time and correct each session."
              : "Ask your administrator to correct the finish time."}
          </p>
          {admin && org && (
            <div className="flex flex-wrap gap-2">
              {missing.map((s) => (
                <button
                  key={s.id}
                  className="quiet-link"
                  onClick={() => setDialog(s)}
                >
                  Correct {names.get(s.employee_id)} ·{" "}
                  {dayLabel(s.started_at, zone)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {dialog && org && (
        <SessionDialog
          org={org}
          session={dialog === "new" ? null : dialog}
          staff={dialog === "new" ? activeStaff : staff}
          selected={activeSelection}
          week={week.key}
          zone={zone}
          asOf={asOf}
          close={() => setDialog(null)}
          saved={(msg) => {
            setNotice(msg);
            setDialog(null);
          }}
        />
      )}
      <section className="panel timesheet-panel">
        <div className="section-head">
          <div>
            <h2>Work sessions</h2>
            {!admin && <small>{zone.replaceAll("_", " ")}</small>}
          </div>
          {admin && (
            <div className="shift-tools">
              {org && activeStaff.length > 0 && (
                <button
                  className="button"
                  onClick={() => {
                    setNotice("");
                    setDialog("new");
                  }}
                >
                  Add session
                </button>
              )}
              <TimesheetEmployeeFilter
                key={selected}
                base={base}
                week={week.key}
                staff={activeStaff}
                selected={activeSelection}
              />
            </div>
          )}
        </div>
        {filteredPerson && !filteredPerson.active && (
          <p className="timesheet-filter-note">
            Showing historical sessions for {filteredPerson.display_name}.
            Choose Filter with All employees to return to the full timesheet.
          </p>
        )}
        {rows.length === 0 ? (
          <div className="empty">
            <CalendarDays />
            <p>No work sessions for this week.</p>
          </div>
        ) : admin ? (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Weekly sessions"
          >
            <table>
              <thead>
                <tr>
                  {[
                    "Employee",
                    "Date",
                    "Clock in",
                    "Clock out",
                    "Hours",
                    "Review",
                    "Note",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr
                    key={s.id}
                    className={org ? "editable-shift" : undefined}
                    onClick={
                      org
                        ? () => {
                            setNotice("");
                            setDialog(s);
                          }
                        : undefined
                    }
                  >
                    <td>
                      {org ? (
                        <button
                          className="employee-link"
                          aria-label={
                            "Open session for " +
                            names.get(s.employee_id) +
                            " on " +
                            dayLabel(s.started_at, zone) +
                            " at " +
                            timeLabel(s.started_at, zone)
                          }
                        >
                          <Person
                            name={names.get(s.employee_id) ?? "Employee"}
                          />
                        </button>
                      ) : (
                        <Person name={names.get(s.employee_id) ?? "Employee"} />
                      )}
                      {s.created_by && (
                        <small className="manual-label">Manual entry</small>
                      )}
                    </td>
                    <td>{dayLabel(s.started_at, zone)}</td>
                    <td>{timeLabel(s.started_at, zone)}</td>
                    <td>{finishLabel(s)}</td>
                    <td>
                      {s.voided_at ? "—" : s.ended_at ? hours(elapsed(s)) : "—"}
                    </td>
                    <td>
                      <Status session={s} />
                    </td>
                    <td>{s.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="session-list">
            {rows.map((s) => (
              <article className="session-card" key={s.id}>
                <div>
                  <strong>{dayLabel(s.started_at, zone)}</strong>
                  <Status session={s} />
                </div>
                <div className="session-time">
                  <span>
                    {timeLabel(s.started_at, zone)} – {finishLabel(s)}
                  </span>
                  <b>
                    {s.voided_at
                      ? "Excluded"
                      : s.ended_at
                        ? hours(elapsed(s))
                        : "Open session"}
                  </b>
                </div>
                {s.note && <p>{s.note}</p>}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
