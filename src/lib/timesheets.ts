import { Temporal } from "@js-temporal/polyfill";

export type Staff = { id: string; display_name: string; active: boolean };
export type Session = {
  id: string;
  employee_id: string;
  started_at: string;
  ended_at: string | null;
  reviewed_at: string | null;
  note: string | null;
  revision: number;
  voided_at: string | null;
  created_by: string | null;
};
export type Week = ReturnType<typeof getWeek>;

export function needsClockOut(
  session: Pick<Session, "started_at" | "ended_at" | "voided_at">,
  now = Date.now(),
) {
  return !session.ended_at && !session.voided_at && now - Date.parse(session.started_at) >= 24 * 60 * 60 * 1000;
}

export function finishDayLabel(start: string, finish: string, zone: string) {
  const first = Temporal.Instant.from(start).toZonedDateTimeISO(zone).toPlainDate();
  const last = Temporal.Instant.from(finish).toZonedDateTimeISO(zone).toPlainDate();
  const days = first.until(last).days;
  return days === 0 ? "" : days === 1 ? "Next day" : `${days} days later`;
}

export function getWeek(
  value: string | undefined,
  zone: string,
  today = Temporal.Now.plainDateISO(zone),
) {
  let day = today;
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    try {
      day = Temporal.PlainDate.from(value);
    } catch {
      /* Use the current week for invalid links. */
    }
  }
  const monday = day.subtract({ days: day.dayOfWeek - 1 });
  const next = monday.add({ weeks: 1 });
  const format = (date: Temporal.PlainDate, year = false) =>
    date.toLocaleString("en-AU", {
      day: "numeric",
      month: "short",
      ...(year && { year: "numeric" }),
    });
  return {
    key: monday.toString(),
    previous: monday.subtract({ weeks: 1 }).toString(),
    next: next.toString(),
    start: monday.toZonedDateTime(zone).toInstant().toString(),
    end: next.toZonedDateTime(zone).toInstant().toString(),
    label: format(monday) + " – " + format(next.subtract({ days: 1 }), true),
  };
}

export function timeLabel(value: string, zone: string) {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}

export function dayLabel(value: string, zone: string) {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(value));
}

// Attendance uses the displayed minute at each endpoint, never rounded seconds.
export function minuteInstant(value: string) {
  return Temporal.Instant.from(value).round({
    smallestUnit: "minute",
    roundingMode: "floor",
  });
}

export function elapsed(
  session: Pick<Session, "started_at" | "ended_at"> & {
    voided_at?: string | null;
  },
  week?: Week,
) {
  if (!session.ended_at || session.voided_at) return 0;
  const start = minuteInstant(session.started_at);
  const end = minuteInstant(session.ended_at);
  const lo =
    week && Temporal.Instant.compare(start, week.start) < 0
      ? Temporal.Instant.from(week.start)
      : start;
  const hi =
    week && Temporal.Instant.compare(end, week.end) > 0
      ? Temporal.Instant.from(week.end)
      : end;
  return Math.max(0, Number(hi.epochNanoseconds - lo.epochNanoseconds) / 1e6);
}

export function hours(ms: number) {
  const minutes = Math.floor(ms / 60000);
  if (!minutes) return "0m";
  return [
    Math.floor(minutes / 60) + "h",
    minutes % 60 ? (minutes % 60) + "m" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function weeklyHours(sessions: Session[], week: Week, zone: string) {
  const saturday = Temporal.PlainDate.from(week.key)
    .add({ days: 5 })
    .toZonedDateTime(zone)
    .toInstant()
    .toString();
  const weekdays = { ...week, end: saturday };
  const weekend = { ...week, start: saturday };
  const weekdayHours = sessions.reduce((sum, session) => sum + elapsed(session, weekdays), 0);
  const weekendHours = sessions.reduce((sum, session) => sum + elapsed(session, weekend), 0);
  return {
    total: weekdayHours + weekendHours,
    weekday: weekdayHours,
    weekend: weekendHours,
  };
}

export function shiftField(instant: string, zone: string) {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(zone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" });
}

// During a spring-forward gap there is no such instant. A repeated autumn time
// has two valid offsets. Preserve subsecond kiosk precision on untouched fields.
export function shiftChoices(
  value: string,
  zone: string,
  original?: string | null,
) {
  if (!value) return [];
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(value);
  } catch {
    return [];
  }
  const choices = (["earlier", "later"] as const).map((disambiguation) =>
    local.toZonedDateTime(zone, {
      disambiguation,
    }),
  );
  const source = original
    ? Temporal.Instant.from(original).toZonedDateTimeISO(zone)
    : null;
  return choices
    .filter(
      (v, i) =>
        v.toPlainDateTime().equals(local) &&
        (i === 0 || v.offset !== choices[0].offset),
    )
    .map((v) => ({
      offset: v.offset,
      instant:
        original &&
        source &&
        source.offset === v.offset &&
        local.equals(shiftField(original, zone))
          ? original
          : v.toInstant().toString(),
    }));
}
