"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Brand } from "@/components/brand";
import { Clock, KioskAuthorisation } from "@/components/kiosk-clock";
import { demoName, demoZone } from "@/lib/demo-workspace";
import { useDemo } from "../demo-provider";

const credentials = { email: "admin@example.test", password: "DemoAdmin123!" };
const noReceipt = async () => null;

export default function DemoKiosk() {
  const demo = useDemo();
  const [exit, setExit] = useState(false);
  const [turn, setTurn] = useState(0);
  const restart = useCallback(() => setTurn(value => value + 1), []);
  const device = demo.activeDevice();
  const example = demo.staff.find(p => p.active);
  return <div className="kiosk">
    <header className="topbar"><Brand /><Link className="quiet-link" href="/preview/admin?view=kiosks">Back to kiosks</Link></header>
    <main className="kiosk-card">
      <p className="sample-tag">Demo kiosk · Refresh to reset</p>
      {device && !exit ? <>
        {example && <p>Try {example.display_name}’s demo PIN <strong>{example.pin}</strong>.</p>}
        <Clock key={turn} context={{ status: "active", name: demoName, zone: demoZone, challenge: "demo", locked: false }}
          clock={demo.now} record={demo.clock} checkReceipt={noReceipt} restart={restart} />
        <button className="quiet-link" onClick={() => setExit(true)}>Exit Kiosk</button>
      </> : <KioskAuthorisation mode={exit ? "exit" : "activate"} demoCredentials={credentials}
        reason="The sample administrator details are filled in for you."
        cancel={exit ? () => setExit(false) : undefined} onSuccess={() => setExit(false)}
        authorise={async (mode, fields) => {
          if (fields.get("email") !== credentials.email || fields.get("password") !== credentials.password)
            return { error: "Use the sample administrator credentials." };
          if (mode === "exit" && device) await demo.commands.revokeDevice("demo", device.id);
          else demo.activate(String(fields.get("name") ?? "Workplace kiosk"));
          return {};
        }} />}
    </main>
  </div>;
}
