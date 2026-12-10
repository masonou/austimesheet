import { WorkspaceShell } from "@/components/workspace-shell";
import { StaffList, TimesheetBoard } from "@/components/timesheet-board";
import { getWeek } from "@/lib/timesheets";
import { requireWorkspace } from "@/lib/workspace";
import { readPages, readRecords } from "@/lib/records";
import { KioskAdmin, type Device } from "@/components/kiosk-admin";
import { EmployeeProfile } from "@/components/employee-profile";
import { validUuid } from "@/lib/kiosk/server";
import { linkedOrigins } from "@/lib/hosts";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AccountSettings } from "@/components/account-settings";
import { VenueBilling } from "@/components/venue-billing";
import { ContactPanel } from "@/components/contact-panel";
import { submitAdminContact } from "../../contact-actions";
import { saveAccountName, saveAccountEmail, saveVenueName, requestAccountPassword } from "../../account-actions";

export default async function Dashboard({
  params,
  searchParams,
}: PageProps<"/workspace/[org]/[role]">) {
  const route = await params;
  const { client, userId, membership } = await requireWorkspace(
    route.org,
    route.role,
  );
  const {
    role,
    organisations: { name, timezone: zone },
  } = membership;
  const query = await searchParams;
  const base = "/workspace/" + route.org + "/" + role;
  const access = await client.rpc("venue_writes_allowed", { org: route.org });
  if (access.error) throw new Error("Could not check venue access.");
  const billingPaused = access.data === false;
  const shell = { name, role, base, billingPaused };
  if (query.view === "support" || query.view === "contact") {
    if (role !== "admin") notFound();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user?.email) throw new Error("Account details unavailable. Please sign in again.");
    return <WorkspaceShell {...shell} support>
      <ContactPanel venueName={name} identity={{
        name: typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : "",
        email: user.email,
      }} submitAction={submitAdminContact.bind(null, route.org)} />
    </WorkspaceShell>;
  }
  if (query.view === "account") {
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) throw new Error("Account details unavailable. Please sign in again.");
    let accountName = typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : "";
    if (role === "employee") {
      const employee = await client.from("employees").select("display_name")
        .eq("organisation_id", route.org).eq("user_id", userId).eq("active", true).maybeSingle();
      if (employee.error) throw new Error("Account details unavailable.");
      if (!employee.data) notFound();
      accountName = employee.data.display_name;
    }
    return <WorkspaceShell {...shell} account>
      <AccountSettings role={role} name={accountName} email={user.email ?? ""} pendingEmail={user.new_email}
        venueName={name} zone={zone} actions={{
          saveName: saveAccountName.bind(null, route.org, role),
          saveEmail: saveAccountEmail.bind(null, route.org, role),
          saveVenue: saveVenueName.bind(null, route.org),
          requestPassword: requestAccountPassword.bind(null, route.org, role),
        }} />
      {role === "admin" && <VenueBilling org={route.org} unavailable={query.billing === "unavailable"} />}
    </WorkspaceShell>;
  }
  const week = getWeek(
    typeof query.week === "string" ? query.week : undefined,
    zone,
  );
  const directory = role === "admin" && query.view === "staff";
  if (directory && query.person) {
    if (!validUuid(query.person)) notFound();
    const { data: profile, error } = await client.rpc("employee_profile", {
      org: route.org,
      employee: query.person,
    });
    if (error) throw new Error("Employee profile unavailable.");
    if (!profile) notFound();
    return (
      <WorkspaceShell {...shell} directory>
        <EmployeeProfile key={profile.id} org={route.org} profile={profile} />
      </WorkspaceShell>
    );
  }
  if (role === "admin" && query.view === "kiosks") {
    const devices = await readPages<Device>((from, to) =>
      client
        .from("kiosk_devices")
        .select("id,name,activated_at,expires_at,revoked_at,last_seen_at", {
          count: "exact",
        })
        .eq("organisation_id", route.org)
        .order("name")
        .order("id")
        .range(from, to),
    );
    return (
      <WorkspaceShell {...shell} kiosks>
        <KioskAdmin
          kioskUrl={
            new URL(
              "/" + membership.organisations.slug,
              linkedOrigins(await headers()).kiosk,
            ).href
          }
          org={route.org}
          devices={devices}
          zone={zone}
          asOf={new Date().getTime()}
        />
      </WorkspaceShell>
    );
  }
  const { staff, sessions, workingNow } = await readRecords(
    client,
    route.org,
    week,
    role === "employee" ? userId : undefined,
  );
  return (
    <WorkspaceShell {...shell} directory={directory}>
      {directory ? (
        <StaffList staff={staff} org={route.org} />
      ) : (
        <TimesheetBoard
          org={role === "admin" && !billingPaused ? route.org : undefined}
          {...{ role, staff, sessions, week, zone, base, workingNow }}
          sessionId={typeof query.session === "string" ? query.session : undefined}
          asOf={new Date().getTime()}
          employee={
            typeof query.employee === "string" ? query.employee : undefined
          }
        />
      )}
    </WorkspaceShell>
  );
}
