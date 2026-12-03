"use client";

import { StaffList, TimesheetBoard } from "@/components/timesheet-board";
import { EmployeeProfile } from "@/components/employee-profile";
import { WorkspaceShell } from "@/components/workspace-shell";
import { KioskAdmin } from "@/components/kiosk-admin";
import { demoEmployeeId, demoZone } from "@/lib/demo-workspace";
import { sampleWeek } from "@/lib/sample";
import { getWeek } from "@/lib/timesheets";
import { useDemo } from "./demo-provider";
import { useState } from "react";
import { DemoAccount } from "./demo-account";
import { ContactPanel } from "@/components/contact-panel";

export function DemoDashboard({ role, query }: {
  role: "admin" | "employee";
  query: Record<string, string | string[] | undefined>;
}) {
  const demo = useDemo();
  const base = "/preview/" + role;
  const directory = role === "admin" && query.view === "staff";
  const kiosks = role === "admin" && query.view === "kiosks";
  const account = query.view === "account";
  const support = role === "admin" && (query.view === "support" || query.view === "contact");
  const week = getWeek(typeof query.week === "string" ? query.week : sampleWeek, demoZone);
  const person = demo.staff.find(p => p.id === demoEmployeeId(String(query.person)));
  const [employeeId, setEmployeeId] = useState(demo.staff[0].id);
  const [loginError, setLoginError] = useState("");
  const staff = role === "admin" ? demo.staff : demo.staff.filter(p => p.id === employeeId && p.active && p.email);
  const sessions = demo.sessions.filter(s => staff.some(p => p.id === s.employee_id) &&
    Date.parse(s.started_at) < Date.parse(week.end) && (!s.ended_at || Date.parse(s.ended_at) > Date.parse(week.start)))
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));

  return <WorkspaceShell name={demo.venue.name} {...{ role, base, directory, kiosks, account, support }} sample>
    {role === "employee" && !account && <details className="panel device-section">
      <summary>Employee preview · {staff[0]?.display_name ?? "Access inactive"}</summary>
      <form className="kiosk-form" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const employee = demo.staff.find(p => p.active && p.email && p.email === String(fields.get("email")).trim().toLowerCase() && p.password === fields.get("password"));
        if (!employee) { setLoginError("Check the demo employee credentials and active status."); return; }
        setEmployeeId(employee.id); setLoginError(""); event.currentTarget.reset();
      }}>
        <p>Use the sample employee login to explore this view.</p>
        <label>Demo employee email<input name="email" type="email" required /></label>
        <label>Demo dashboard password<input name="password" type="password" autoComplete="off" required /></label>
        <button className="button">Switch employee</button>
        {loginError && <p role="alert">{loginError}</p>}
      </form>
    </details>}
    {support ? <ContactPanel identity={demo.admin} venueName={demo.venue.name} sample
      submitAction={async () => ({ sentTo: demo.admin.email })} /> :
      account ? <DemoAccount {...{ role, employeeId }} /> :
      kiosks ? <KioskAdmin org="demo" devices={demo.devices} kioskUrl="/preview/kiosk" zone={demoZone} asOf={demo.now().getTime()} /> :
      directory && person ? <EmployeeProfile key={person.id} org="demo" profile={{
        id: person.id, active: person.active, name: person.display_name, email: person.email,
        accountStatus: person.invitationPending ? "Invitation pending" : person.email ? "Linked" : "Kiosk only", pinStatus: "assigned", canManageLogin: true,
      }} /> :
      directory ? <StaffList org="demo" staff={demo.staff} /> :
      <TimesheetBoard {...{ role, base, staff, sessions, week }} zone={demoZone} sessionId={typeof query.session === "string" ? query.session : undefined} asOf={demo.now().getTime()}
        workingNow={demo.sessions.filter(s => !s.ended_at && !s.voided_at && Date.parse(s.started_at) <= demo.now().getTime()).length}
        org={role === "admin" ? "demo" : undefined} employee={typeof query.employee === "string" ? demoEmployeeId(query.employee) : undefined} />}
  </WorkspaceShell>;
}
