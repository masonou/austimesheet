"use client";
import { useWorkspaceCommands } from "./workspace-commands";

import Link from "next/link";
import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import styles from "./kiosk-admin.module.css";

export type Device = {
  id: string;
  name: string;
  activated_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  last_seen_at: string | null;
};

export function KioskAdmin({
  org,
  devices,
  kioskUrl,
  zone,
  asOf,
}: {
  org: string;
  devices: Device[];
  kioskUrl: string;
  zone: string;
  asOf: number;
}) {
  const { deleteDevice, renameDevice } = useWorkspaceCommands();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState("");

  const [editing, setEditing] = useState("");

  async function remove(id: string) {
    setBusy(true);
    setMessage("");
    try {
      const result = await deleteDevice(org, id);
      setMessage(result.error || "Kiosk deleted.");
    } catch {
      setMessage("Deletion could not be confirmed. Refresh the kiosk list.");
    } finally {
      setBusy(false);
      setConfirm("");
    }
  }
  return (
    <>
      <p className="eyebrow">
        <span className="rule" /> Workplace devices
      </p>
      <p className="lead">
        <Link
          className={styles.openKiosk}
          href={kioskUrl}
          target={org === "demo" ? undefined : "_blank"}
          rel="noopener noreferrer"
        >
          Open Kiosk {org === "demo" ? "→" : "↗"}
        </Link>
      </p>
      {message && (
        <p className="device-section" role="status">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="section-head">
          <h2>Registered kiosks</h2>
        </div>
        {!devices.length && <p className="empty">No registered kiosks yet.</p>}
        {devices.map((d) => {
          const active =
            !d.revoked_at && d.expires_at && Date.parse(d.expires_at) > asOf;
          const status = d.revoked_at
            ? "Revoked"
            : active
              ? "Active"
              : d.expires_at
                ? "Expired"
                : "Inactive";
          return (
            <div className="directory-row" key={d.id}>
              <div>
                {editing === d.id ? (
                  <form
                    className="kiosk-form"
                    action={async (fields) => {
                      setBusy(true);
                      try {
                        const reply = await renameDevice(
                          org,
                          d.id,
                          String(fields.get("name") ?? ""),
                        );
                        setMessage(reply.error || "Kiosk name updated.");
                        if (!reply.error) setEditing("");
                      } catch {
                        setMessage(
                          "Could not confirm the new name. Refresh the list.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Input
                      name="name"
                      aria-label="Device name"
                      defaultValue={d.name}
                      maxLength={80}
                      required
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" disabled={busy}>
                        Save name
                      </Button>
                      <Button
                        className="button-secondary"
                        type="button"
                        onClick={() => setEditing("")}
                        disabled={busy}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className={styles.deviceHeading}>
                    <strong>{d.name}</strong>
                    <span
                      className={"status " + (active ? "reviewed" : "archived")}
                    >
                      {status}
                    </span>
                  </div>
                )}
                <p>
                  {d.last_seen_at &&
                    "Last active " +
                      new Intl.DateTimeFormat("en-AU", {
                        timeZone: zone,
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(d.last_seen_at))}
                  {!d.last_seen_at && "Awaiting device check-in"}
                </p>
              </div>
              <div className={styles.deviceActions}>
                {editing !== d.id && (
                  <button
                    className="quiet-link"
                    disabled={busy}
                    onClick={() => setEditing(d.id)}
                  >
                    Rename
                  </button>
                )}
                {confirm === d.id ? (
                  <div className="grid gap-3">
                    <p>
                      Delete this kiosk permanently? Recorded shifts will be
                      kept.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        className={styles.deleteButton}
                        disabled={busy}
                        onClick={() => remove(d.id)}
                      >
                        Confirm deletion
                      </Button>
                      <Button
                        className="button-secondary"
                        disabled={busy}
                        onClick={() => setConfirm("")}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    className={styles.deleteButton}
                    disabled={busy}
                    onClick={() => setConfirm(d.id)}
                  >
                    Delete kiosk
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </section>
      <details className={styles.help}>
        <summary>How kiosks work</summary>
        <p>
          A kiosk is a shared tablet or computer. Select Open Kiosk on that
          device and activate it with your admin login. You only need to
          activate it once. Staff then use their PIN to clock in and out. Their
          hours appear in Timesheets.
        </p>
      </details>
    </>
  );
}
