"use client";
import { useWorkspaceCommands } from "./workspace-commands";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Temporal } from "@js-temporal/polyfill";
import * as Popover from "@radix-ui/react-popover";
import { DayPicker } from "react-day-picker";
import { CalendarDays } from "lucide-react";
import { EmployeePicker } from "./employee-picker";
import { Button } from "./ui/button";
import {
  elapsed,
  hours,
  shiftChoices,
  shiftField,
  needsClockOut,
  type Session,
  type Staff,
} from "@/lib/timesheets";
import type { SessionChange, HistoryEntry } from "@/app/workspace/session-actions";

export function sessionStatus(s: Session) {
  return s.voided_at
    ? "Voided"
    : s.reviewed_at
      ? "Reviewed"
      : s.ended_at
        ? "Pending"
        : "Open";
}
function stamp(value: string | null, zone: string) {
  if (!value) return "Open";
  const t = Temporal.Instant.from(value).toZonedDateTimeISO(zone);
  return (
    t.toPlainDateTime().toString({ smallestUnit: "minute" }).replace("T", " ") +
    " (" +
    t.offset +
    ")"
  );
}

function useShiftField(value: string, zone: string, original?: string | null) {
  const [offset, setOffset] = useState("");
  const choices = shiftChoices(value, zone, original);
  const selected = choices.length === 1 ? choices[0] : choices.find((c) =>
    offset ? c.offset === offset : original && c.instant === original,
  );
  return { value, choices, selected, setOffset };
}

function WorkDate({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [desktop, setDesktop] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 701px)");
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [year, month, date] = value.split("-").map(Number);
  const selected = new Date(year, month - 1, date);
  if (!desktop) return <label>Work date<input type="date" required value={value} onChange={e => onChange(e.target.value)} /></label>;
  return <div className="shift-date-time">
    <span>Work date</span>
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild><button type="button" className="shift-date-button" aria-label="Work date">
        {new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(selected).replace(",", "")}
        <CalendarDays size={18} />
      </button></Popover.Trigger>
      <Popover.Content className="shift-calendar" sideOffset={4} align="start">
        <DayPicker mode="single" selected={selected} defaultMonth={selected} autoFocus onSelect={day => {
          if (!day) return;
          onChange([day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-"));
          setOpen(false);
        }} />
      </Popover.Content>
    </Popover.Root>
  </div>;
}

function TimeInput({ label, field, required, onChange }: {
  label: string; field: ReturnType<typeof useShiftField>; required: boolean; onChange: (value: string) => void;
}) {
  return <div>
    <label>{label}<input type="time" aria-label={label + " time"} required={required}
      value={field.value.split("T")[1] || ""} onChange={e => { field.setOffset(""); onChange(e.target.value); }} /></label>
    {field.choices.length === 2 && <label>{label} UTC offset
      <select required value={field.selected?.offset ?? ""} onChange={e => field.setOffset(e.target.value)}>
        <option value="">Choose the occurrence</option>
        {field.choices.map(c => <option key={c.offset} value={c.offset}>UTC{c.offset}</option>)}
      </select>
    </label>}
    {field.value && !field.choices.length && <small>This local time does not exist during the daylight-saving change.</small>}
  </div>;
}

export function SessionDialog({
  org,
  session: initialSession,
  staff,
  selected,
  week,
  zone,
  close,
  saved,
  asOf,
}: {
  org: string;
  session: Session | null;
  staff: Staff[];
  selected: string;
  week: string;
  zone: string;
  close: () => void;
  saved: (message: string) => void;
  asOf: number;
}) {
  const [session, setSession] = useState(initialSession);
  const [feedback, setFeedback] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const { changeSession, sessionHistory } = useWorkspaceCommands();
  const router = useRouter();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const [id] = useState(() => session?.id ?? crypto.randomUUID());
  const [mode, setMode] = useState<"details" | "edit" | "void">(
    session ? "details" : "edit",
  );
  const [employee, setEmployee] = useState(
    session?.employee_id || selected || "",
  );
  const [note, setNote] = useState(session?.note ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const initialStart = session ? shiftField(session.started_at, zone) : week + "T09:00";
  const initialFinish = session?.ended_at ? shiftField(session.ended_at, zone) : session ? "" : week + "T17:00";
  const initialDays = initialFinish ? Temporal.PlainDate.from(initialStart.split("T")[0]).until(initialFinish.split("T")[0]).days : 0;
  const [workDate, setWorkDate] = useState(initialStart.split("T")[0]);
  const [startTime, setStartTime] = useState(initialStart.split("T")[1]);
  const [finishTime, setFinishTime] = useState(initialFinish.split("T")[1] || "");
  const [finishDays, setFinishDays] = useState(initialDays);
  const [differentDate, setDifferentDate] = useState(initialDays > 1);
  const finishDate = Temporal.PlainDate.from(workDate).add({ days: finishDays }).toString();
  const start = useShiftField(workDate + "T" + startTime, zone, session?.started_at);
  const finish = useShiftField(finishTime ? finishDate + "T" + finishTime : "", zone, session?.ended_at);
  const from = start.selected?.instant,
    to = finish.selected?.instant;
  const validInterval = !!from && !!to && Temporal.Instant.compare(from, to) < 0;
  const duration =
    from && to
      ? elapsed({ started_at: from, ended_at: to, voided_at: null })
      : 0;
  const person = staff.find((p) => p.id === employee)?.display_name;
  async function submit(operation: SessionChange["operation"]) {
    if (busy) return;
    if (
      operation === "create" &&
      !staff.some((person) => person.id === employee)
    ) {
      setError("Select an employee from the list.");
      return;
    }
    if (
      (operation === "create" || operation === "edit") &&
      (!from || (finish.value && !to) || (to && !validInterval))
    ) {
      setError("Choose valid times with the finish after the start.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await changeSession(org, {
        operation,
        id,
        employee,
        revision: session?.revision ?? null,
        start: from,
        finish: to,
        note: note || null,
        reason: operation === "void" ? reason : undefined,
      });
      if (result.error) {
        setError(result.error);
        if (result.stale) router.refresh();
        return;
      }
      if (operation === "reopen" && session && result.revision) {
        setSession({
          ...session,
          reviewed_at: null,
          revision: result.revision,
        });
        setFeedback("Session reopened for correction.");
        setHistory(null);
        setMode("edit");
        return;
      }
      saved(
        {
          create: "Session added.",
          edit: "Session updated.",
          review: "Session marked Reviewed.",
          reopen: "Session reopened for correction.",
          void: "Session voided.",
        }[operation],
      );
    } catch {
      setError(
        "Save could not be confirmed. Refresh the timesheet to check the record.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="shift-dialog"
      aria-labelledby="shift-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <div>
          <p className="eyebrow">{zone.replaceAll("_", " ")}</p>
          <h2 id="shift-title">
            {!session
              ? "Add session"
              : mode === "edit"
                ? "Edit session"
                : mode === "void"
                  ? "Void session"
                  : "Session details"}
          </h2>
        </div>
        <button
          type="button"
          className="quiet-link"
          disabled={busy}
          onClick={close}
        >
          Close
        </button>
      </header>
      {session && (
        <p className="shift-person">
          <strong>{person}</strong> · {sessionStatus(session)}
          {session.created_by && " · Manually created"}
        </p>
      )}
      {session && needsClockOut(session, asOf) && <p className="report-warning" role="status">Missing clock-out: this session has been open for over 24 hours. Correct the finish time; no hours are included in payroll while it remains open.</p>}
      {mode === "details" && session && (
        <>
          <dl className="shift-summary">
            <dt>Clock in</dt>
            <dd>{stamp(session.started_at, zone)}</dd>
            <dt>Clock out</dt>
            <dd>{stamp(session.ended_at, zone)}</dd>
            <dt>Total hours</dt>
            <dd>
              {session.voided_at
                ? "Excluded"
                : session.ended_at
                  ? hours(elapsed(session))
                  : "In progress"}
            </dd>
            <dt>Note</dt>
            <dd>{session.note || "—"}</dd>
          </dl>
          {!session.voided_at && (
            <div className="shift-controls">
              {session.reviewed_at ? (
                <Button disabled={busy} onClick={() => submit("reopen")}>
                  Reopen for correction
                </Button>
              ) : (
                <>
                  {session.ended_at && (
                    <Button disabled={busy} onClick={() => submit("review")}>
                      Mark Reviewed
                    </Button>
                  )}
                  <button disabled={busy} onClick={() => setMode("edit")}>
                    Edit session
                  </button>
                  <button disabled={busy} onClick={() => setMode("void")}>
                    Void session
                  </button>
                </>
              )}
            </div>
          )}
          <details
            onToggle={async (e) => {
              if (e.currentTarget.open && history === null) {
                try {
                  setHistory(await sessionHistory(org, id));
                } catch {
                  setError("Could not load change history.");
                }
              }
            }}
          >
            <summary>Change history</summary>
            {history === null ? (
              <p>Loading…</p>
            ) : !history.length ? (
              <p>No administrator changes recorded.</p>
            ) : (
              history.map((h) => (
                <article className="shift-history" key={h.id}>
                  <strong>
                    {
                      {
                        create: "Manually created",
                        edit: "Edited",
                        review: "Reviewed",
                        reopen: "Reopened",
                        void: "Voided",
                      }[h.event]
                    }
                  </strong>{" "}
                  · {stamp(h.changed_at, zone)}
                  <p>{h.reason}</p>
                  {h.event === "edit" && (
                    <>
                      <p>
                        Before: {stamp(h.old_started_at, zone)} –{" "}
                        {stamp(h.old_ended_at, zone)}
                      </p>
                      <p>
                        After: {stamp(h.new_started_at, zone)} –{" "}
                        {stamp(h.new_ended_at, zone)}
                      </p>
                    </>
                  )}
                  {h.before_state?.note !== h.after_state?.note && (
                    <p>
                      Note: {h.before_state?.note || "—"} →{" "}
                      {h.after_state?.note || "—"}
                    </p>
                  )}
                </article>
              ))
            )}
          </details>
        </>
      )}
      {mode !== "details" && (
        <form
          className="shift-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(mode === "void" ? "void" : session ? "edit" : "create");
          }}
        >
          {mode === "edit" && (
            <>
              {!session && (
                <EmployeePicker
                  label="Employee"
                  staff={staff}
                  value={employee}
                  onSelect={setEmployee}
                  disabled={busy}
                  showLabel
                />
              )}
              <WorkDate value={workDate} onChange={value => {
                if (!value) return;
                setWorkDate(value); start.setOffset(""); finish.setOffset("");
              }} />
              <TimeInput field={start} label="Clock in" required onChange={setStartTime} />
              <TimeInput field={finish} label="Clock out" required={!session || !!session.ended_at} onChange={setFinishTime} />
              {!differentDate ? <label className="shift-next-day">
                <input type="checkbox" checked={finishDays === 1} onChange={e => { setFinishDays(e.target.checked ? 1 : 0); finish.setOffset(""); }} />
                Finishes next day
              </label> : <label>
                Clock-out date
                <input type="date" required min={workDate} value={finishDate} onChange={e => {
                  if (!e.target.value) return;
                  setFinishDays(Temporal.PlainDate.from(workDate).until(e.target.value).days);
                  finish.setOffset("");
                }} />
              </label>}
              <button className="quiet-link" type="button" onClick={() => { setDifferentDate(!differentDate); finish.setOffset(""); if (differentDate) setFinishDays(Math.min(1, finishDays)); }}>
                {differentDate ? "Use same / next day" : "Choose a different clock-out date"}
              </button>
              {!finishTime && session && <small>Leave clock out empty to keep this session open. Open sessions are excluded from payroll totals.</small>}
              <strong>
                Total hours · {validInterval ? hours(duration) : "—"}
              </strong>
              <label>
                Note
                <textarea
                  aria-label="Note"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </>
          )}
          {mode === "void" && (
            <p>
              This session will be excluded from weekly totals. Its attendance
              and change history will remain available.
            </p>
          )}
          {mode === "void" && (
            <label>
              Note
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          <div className="shift-controls">
            <Button disabled={busy}>
              {mode === "void"
                ? "Confirm void"
                : session
                  ? "Save changes"
                  : "Add session"}
            </Button>
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {feedback && <p role="status">{feedback}</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
