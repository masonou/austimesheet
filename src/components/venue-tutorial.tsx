"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Check, ChevronDown, ChevronUp, Circle, X } from "lucide-react";
import { getVenueTutorial, saveVenueTutorial } from "@/app/workspace/tutorial-actions";
import { venueTutorialSteps, type VenueTutorialState } from "@/lib/venue-tutorial";
import { Button } from "./ui/button";
import styles from "./venue-tutorial.module.css";

export function VenueTutorial({ org, kioskUrl, initial }: {
  org: string; kioskUrl: string; initial: VenueTutorialState;
}) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [dialogIssue, setDialogIssue] = useState("");
  const confirmation = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const requestVersion = useRef(0);
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const base = "/workspace/" + org + "/admin";
  const destinations = {
    staff: base + "?view=staff",
    kiosks: base + "?view=kiosks",
    clock: kioskUrl,
    timesheets: base,
    reports: base + "/reports",
  };
  const completed = venueTutorialSteps.filter(step => state.steps.includes(step.id)).length;

  useEffect(() => {
    if (state.dismissed) return;
    let active = true;
    async function refresh() {
      if (document.hidden || saving.current) return;
      const version = ++requestVersion.current;
      try {
        const result = await getVenueTutorial(org);
        if (!active || version !== requestVersion.current) return;
        if (result.error) setIssue(result.error);
        else {
          setState(result.state ?? { steps: [], minimized: false, dismissed: true });
          setIssue("");
        }
      } catch {
        if (active && version === requestVersion.current) setIssue("Couldn’t refresh your setup progress. Please try again.");
      }
    }
    void refresh();
    const interval = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [org, pathname, query, state.dismissed]);

  async function save(minimize: boolean, dismiss: boolean) {
    if (saving.current) return;
    saving.current = true;
    ++requestVersion.current;
    setBusy(true);
    setIssue("");
    setDialogIssue("");
    try {
      const result = await saveVenueTutorial(org, minimize, dismiss);
      if (result.error || !result.state) {
        const message = result.error ?? "Couldn’t save your preference. Please try again.";
        if (confirmation.current?.open) setDialogIssue(message);
        else setIssue(message);
        return;
      }
      if (dismiss) confirmation.current?.close();
      setState(result.state);
    } catch {
      const message = "Couldn’t save your preference. Please try again.";
      if (confirmation.current?.open) setDialogIssue(message);
      else setIssue(message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function dismiss() {
    if (completed === venueTutorialSteps.length) void save(state.minimized, true);
    else {
      setDialogIssue("");
      confirmation.current?.showModal();
    }
  }

  if (state.dismissed) return null;
  return <>
    <aside className={styles.widget} aria-label="Venue setup tutorial">
      <header className={styles.header}>
        <button className={styles.toggle} onClick={() => save(!state.minimized, false)} disabled={busy}
          aria-expanded={!state.minimized} aria-controls="venue-tutorial-tasks">
          <span>Venue setup <small aria-live="polite" aria-atomic="true">{completed} of {venueTutorialSteps.length} complete</small></span>
          {state.minimized ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
        </button>
        <button className={styles.iconButton} onClick={dismiss} disabled={busy} aria-label="Dismiss setup tutorial">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div id="venue-tutorial-tasks" className={styles.content} hidden={state.minimized}>
        <progress value={completed} max={venueTutorialSteps.length} aria-label="Venue setup progress" />
        <ul>
          {venueTutorialSteps.map(step => {
            const done = state.steps.includes(step.id);
            return <li key={step.id}>
              <Link href={destinations[step.destination]} className={done ? styles.completed : undefined}
                target={step.destination === "clock" ? "_blank" : undefined}
                rel={step.destination === "clock" ? "noopener noreferrer" : undefined}>
                <span className={styles.indicator} aria-hidden>{done ? <Check size={14} /> : <Circle size={18} />}</span>
                <span>{step.label}</span>
                {done && <span className="sr-only">Completed</span>}
                {step.destination === "clock" && <span className="sr-only">Opens in a new tab</span>}
              </Link>
            </li>;
          })}
        </ul>
      </div>
      {issue && <p className={styles.issue} role="alert">{issue}</p>}
    </aside>
    <dialog ref={confirmation} className={styles.dialog} aria-labelledby="tutorial-dismiss-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <div className={styles.brand}><Image src="/shiftbook.svg" width={30} height={30} alt="" />Shiftbook</div>
      <h2 id="tutorial-dismiss-title">Dismiss your setup tutorial?</h2>
      <p>You haven’t completed all the steps. Dismissing this tutorial hides it permanently for your account at this venue. You won’t see it again.</p>
      {dialogIssue && <p className="error" role="alert">{dialogIssue}</p>}
      <div className={styles.dialogActions}>
        <Button className="button-secondary" autoFocus disabled={busy} onClick={() => confirmation.current?.close()}>Keep tutorial</Button>
        <Button disabled={busy} onClick={() => save(state.minimized, true)}>{busy ? "Saving…" : "Dismiss forever"}</Button>
      </div>
    </dialog>
  </>;
}
