"use client";

import { AccountSettings } from "@/components/account-settings";
import { demoZone } from "@/lib/demo-workspace";
import { useDemo } from "./demo-provider";

export function DemoAccount({ role, employeeId }: { role: "admin" | "employee"; employeeId: string }) {
  const demo = useDemo();
  const employee = demo.staff.find(p => p.id === employeeId && p.active && p.email);
  if (role === "employee" && !employee) return <p className="empty">This demo employee’s dashboard access is inactive.</p>;
  return <AccountSettings role={role} sample venueName={demo.venue.name} zone={demoZone}
    name={role === "admin" ? demo.admin.name : employee!.display_name}
    email={role === "admin" ? demo.admin.email : employee!.email!}
    actions={demo.accountActions(role, employeeId)} />;
}
