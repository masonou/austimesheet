import Link from "next/link";
import {
  ArrowUpRight,
  Building2,
  ChartColumn,
  CalendarDays,
  FlaskConical,
  LogOut,
  Monitor,
  Headset,
  Users,
  UserRound,
} from "lucide-react";
import type { Role } from "@/lib/workspace";
import { signOut } from "@/app/auth-actions";
import { Brand } from "./brand";
import { venueWritesPaused } from "@/lib/billing";

export function WorkspaceShell({
  children,
  name,
  role,
  base,
  sample = false,
  directory = false,
  kiosks = false,
  reports = false,
  account = false,
  support = false,
  billingPaused = false,
}: {
  children: React.ReactNode;
  name: string;
  role: Role;
  base: string;
  sample?: boolean;
  directory?: boolean;
  kiosks?: boolean;
  reports?: boolean;
  account?: boolean;
  support?: boolean;
  billingPaused?: boolean;
}) {
  return (
    <div className="workspace">
      <header className="topbar">
        <Brand href={base} />
        <div className="account">
          {sample ? (
            <>
              <span className="sample-tag">
                <FlaskConical size={14} /> Demo · Refresh to reset
              </span>
              <Link href="/account/sign-in">Sign in</Link>
            </>
          ) : (
            <>
              <form action={signOut}>
                <button aria-label="Sign out">
                  <LogOut size={17} />
                  <span>Sign out</span>
                </button>
              </form>
            </>
          )}
        </div>
      </header>
      <div className="work-grid">
        <aside className="sidebar">
          <div className="business">
            <span className="business-icon">
              <Building2 size={20} />
            </span>
            <div>
              <strong>{name}</strong>
              <small>{role === "admin" ? "Administrator" : "Employee"}</small>
            </div>
          </div>
          <nav aria-label="Workspace">
            <Link
              href={base}
              aria-current={
                !directory && !kiosks && !reports && !account && !support ? "page" : undefined
              }
            >
              <CalendarDays size={18} /> Timesheets
            </Link>
            {role === "admin" && (
              <Link
                href={base + "?view=staff"}
                aria-current={directory ? "page" : undefined}
              >
                <Users size={18} /> Employees
              </Link>
            )}
            {role === "admin" && (
              <Link
                href={base + "?view=kiosks"}
                aria-current={kiosks ? "page" : undefined}
              >
                <Monitor size={18} /> Kiosks
              </Link>
            )}
            {role === "admin" && (
              <Link
                href={base + "/reports"}
                aria-current={reports ? "page" : undefined}
              >
                <ChartColumn size={18} /> Reports
              </Link>
            )}
            <Link href={base + "?view=account"} aria-current={account ? "page" : undefined}>
              <UserRound size={18} /> Account
            </Link>
            {role === "admin" && (
              <Link href={base + "?view=support"} aria-current={support ? "page" : undefined}>
                <Headset size={18} /> Support
              </Link>
            )}
          </nav>
          {sample && (
            <Link
              className="switch-view"
              href={role === "admin" ? "/preview/employee" : "/preview/admin"}
            >
              {role === "admin" ? "Employee preview" : "Admin preview"}
              <ArrowUpRight size={16} />
            </Link>
          )}
        </aside>
        <main className="board">
          {billingPaused && <p className="account-notice" role="status">
            {venueWritesPaused}{" "}
            {role === "admin" && !account && <Link href={base + "?view=account"}>Open billing settings</Link>}
          </p>}
          {children}
        </main>
      </div>
    </div>
  );
}
