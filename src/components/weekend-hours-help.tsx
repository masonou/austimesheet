"use client";

import { useId, useState } from "react";
import { CircleHelp } from "lucide-react";

export function WeekendHoursHelp({ saturday, sunday }: { saturday: string; sunday: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <span
      className="weekend-hours-help"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={event => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        className="weekend-hours-trigger"
        aria-label="Show weekend hours breakdown"
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
      >
        <CircleHelp aria-hidden="true" />
      </button>
      {open && (
        <span className="weekend-hours-tooltip" id={id} role="tooltip">
          <span>Saturday <b>{saturday} hours</b></span>
          <span>Sunday <b>{sunday} hours</b></span>
        </span>
      )}
    </span>
  );
}
