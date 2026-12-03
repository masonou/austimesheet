import type { WorkspaceCommands } from "@/components/workspace-commands";
import type { Device } from "@/components/kiosk-admin";
import type { HistoryEntry, SessionChange } from "@/app/workspace/session-actions";
import type { clockWithPin } from "@/app/kiosk/actions";
import type { Session, Staff } from "./timesheets";
import { sampleSessions, sampleStaff } from "./sample";
import { validAccountEmail, validAccountName, type AccountActions } from "./account-settings";

export const demoName = "Wattle Lane Café";
export const demoZone = "Australia/Brisbane";

type DemoEmployee = Staff & { pin: string; email: string | null; password: string | null; invitationPending?: boolean };
const ids = new Map(sampleStaff.map((person, i) => [person.id, "00000000-0000-4000-8000-00000000000" + i]));
export const demoEmployeeId = (value: string) => ids.get(value) ?? value;

export function createDemoWorkspace() {
  const venue = { name: demoName };
  const admin = { name: "Morgan Harris", email: "admin@example.test" };
  const staff: DemoEmployee[] = sampleStaff.map((p, i) => ({
    ...p, id: demoEmployeeId(p.id), pin: String(123456 + i),
    email: i === 0 ? "alex@example.test" : null, password: i === 0 ? "SampleAlex123!" : null,
  }));
  const sessions: Session[] = sampleSessions.map(s => ({ ...s, employee_id: demoEmployeeId(s.employee_id) }));
  const history = new Map<string, HistoryEntry[]>();
  const devices: Device[] = [];
  // The kiosk runs on the Sunday of the illustrated week, so its shifts appear on the board.
  const opened = Date.now();
  const now = () => new Date(Date.parse("2026-11-22T10:00:00+10:00") + Date.now() - opened);
  const find = (id: string) => staff.find(p => p.id === id)!;
  let revision = 0;
  const listeners = new Set<() => void>();
  function changed() {
    revision++;
    for (const notify of listeners) notify();
  }
  function allocatePin(choice: string | null, id: string) {
    const taken = (pin: string) => staff.some(p => p.id !== id && p.pin === pin);
    if (choice !== null) return /^\d{6}$/.test(choice) && !taken(choice) ? choice : null;
    let pin: string;
    do { pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0"); } while (taken(pin));
    return pin;
  }
  function changeShift(change: SessionChange) {
    const { operation, id, employee } = change;
    const prior = sessions.find(s => s.id === id);
    if (operation === "create" ? prior || !find(employee)?.active : !prior || prior.revision !== change.revision)
      return { error: "This session changed. Reopen the timesheet.", stale: true };
    if (prior?.voided_at || (prior?.reviewed_at && operation !== "reopen"))
      return { error: "Reopen a reviewed session before changing it." };
    const stamp = now().toISOString();
    const next: Session = prior ? { ...prior, revision: prior.revision + 1 } : {
      id, employee_id: employee, revision: 1, created_by: "Demo administrator",
      started_at: "", ended_at: null, note: null, voided_at: null, reviewed_at: null,
    };
    if (operation === "edit" || operation === "create") {
      const start = Date.parse(change.start ?? "");
      const end = change.finish ? Date.parse(change.finish) : Infinity;
      if (!Number.isFinite(start) || !(end > start) || start > Date.now() ||
        (change.finish ? end > Date.now() : !prior || prior.ended_at))
        return { error: "Choose valid past times with the finish after the start." };
      if (sessions.some(s => s.id !== id && s.employee_id === employee && !s.voided_at &&
        Date.parse(s.started_at) < end && (!s.ended_at || Date.parse(s.ended_at) > start)))
        return { error: "These times overlap another session for this employee." };
      next.started_at = change.start!;
      next.ended_at = change.finish ?? null;
      next.note = change.note ?? null;
    } else if (operation === "void") next.voided_at = stamp;
    else if (operation === "review" && !next.ended_at) return { error: "Close the shift before reviewing it." };
    else next.reviewed_at = operation === "review" ? stamp : null;
    history.set(id, [{
      id: crypto.randomUUID(), event: operation, changed_at: stamp, changed_by: "Demo administrator",
      reason: change.reason ?? "", old_started_at: prior?.started_at ?? null, old_ended_at: prior?.ended_at ?? null,
      new_started_at: next.started_at, new_ended_at: next.ended_at, before_state: prior ? { note: prior.note } : null,
      after_state: { note: next.note },
    }, ...(history.get(id) ?? [])]);
    if (prior) sessions[sessions.indexOf(prior)] = next;
    else sessions.push(next);
    changed();
    return { error: "", revision: next.revision };
  }

  const commands: WorkspaceCommands = {
    changeSession: async (_, change) => changeShift(change),
    sessionHistory: async (_, id) => history.get(id) ?? [],
    async assignPin(_, id, choice) {
      const pin = allocatePin(choice, id);
      if (!pin) return { error: "Choose a unique six-digit PIN." };
      find(id).pin = pin; changed(); return {};
    },
    async revealPin(_, id) { return { pin: find(id).pin }; },
    async renameEmployee(_, id, name) {
      if (!name.trim()) return { error: "Enter an employee name." };
      find(id).display_name = name.trim(); changed(); return { error: "" };
    },
    async setEmployeeActive(_, id, active) {
      find(id).active = active; changed(); return { error: "" };
    },
    async createEmployee(_, id, fields) {
      const name = String(fields.get("name") ?? "").trim();
      const email = String(fields.get("email") ?? "").trim().toLowerCase();
      const pin = allocatePin(fields.has("pin") ? String(fields.get("pin")) : null, id);
      if (!name || !pin) return { error: "Enter a name and a unique six-digit PIN." };
      if (email && staff.some(p => p.email === email)) return { error: "Email already in directory." };
      staff.push({ id, display_name: name, active: true, pin, email: email || null, password: null, invitationPending: !!email });
      changed();
      return { message: email ? "Employee added. Demo invitation prepared; no email was sent." : "Employee added." };
    },
    async manageLogin(_, id, kind, address) {
      const person = find(id);
      const email = kind === "reset" ? person.email : address.trim().toLowerCase();
      if (!email || staff.some(p => p.id !== id && p.email === email)) return { error: "Choose an available email." };
      person.email = email;
      if (kind === "enable") person.invitationPending = true;
      changed();
      return { message: "Demo only: invitation or password reset prepared. No email was sent." };
    },
    async renameDevice(_, id, label) {
      if (!label.trim()) return { error: "Enter a kiosk name." };
      devices.find(d => d.id === id)!.name = label.trim(); changed(); return { error: "" };
    },
    async deleteDevice(_, id) {
      const index = devices.findIndex(d => d.id === id);
      if (index !== -1) devices.splice(index, 1);
      changed(); return { error: "" };
    },
  };
  const activeDevice = () => devices.find(d => !d.revoked_at);
  function activate(name: string) {
    if (!name.trim() || activeDevice()) return;
    const at = now().toISOString();
    devices.unshift({ id: crypto.randomUUID(), name: name.trim(), activated_at: at, revoked_at: null,
      expires_at: "9999-01-01T00:00:00Z", last_seen_at: at });
    changed();
  }
  const clock: typeof clockWithPin = async pin => {
    const person = staff.find(p => p.pin === pin && p.active);
    const device = activeDevice();
    if (!person || !device) return { status: "error", message: "PIN not recognised at this kiosk.", challenge: "demo" };
    const open = sessions.find(s => !s.voided_at && s.employee_id === person.id && !s.ended_at);
    const at = now().toISOString();
    if (sessions.some(s => s.employee_id === person.id && !s.voided_at && s !== open &&
      Date.parse(s.started_at) <= Date.parse(at) && (!s.ended_at || Date.parse(s.ended_at) > Date.parse(open?.started_at ?? at))))
      return { status: "error", message: "This time overlaps another shift.", challenge: "demo" };
    if (open) {
      if (Date.parse(open.started_at) >= Date.parse(at)) return { status: "error", message: "The open shift starts after the demo clock.", challenge: "demo" };
      open.ended_at = at; open.revision++;
    } else sessions.push({ id: crypto.randomUUID(), employee_id: person.id, started_at: at, ended_at: null,
      voided_at: null, reviewed_at: null, revision: 1, note: null, created_by: null });
    device.last_seen_at = at;
    changed();
    return { status: "recorded", firstName: person.display_name.split(" ")[0], action: open ? "out" : "in", at };
  };
  function accountActions(role: "admin" | "employee", employee: string): AccountActions {
    return {
      saveName: async name => {
        if (!validAccountName(name)) return { error: "Enter a name of up to 120 characters." };
        if (role === "admin") admin.name = name.trim();
        else {
          if (!find(employee)?.active) return { error: "Employee account unavailable." };
          find(employee).display_name = name.trim();
        }
        changed();
        return { message: "Name saved." };
      },
      saveEmail: async email => {
        const address = email.trim().toLowerCase();
        if (!validAccountEmail(address)) return { error: "Enter a valid email address." };
        if (staff.some(p => (role !== "employee" || p.id !== employee) && p.email === address) ||
          (role === "employee" && address === admin.email)) return { error: "That email address is already in use." };
        if (role === "admin") admin.email = address;
        else {
          if (!find(employee)?.active) return { error: "Employee account unavailable." };
          find(employee).email = address;
        }
        changed();
        return { message: "Demo email updated. No confirmation email is sent in the demo." };
      },
      saveVenue: async name => {
        if (role !== "admin") return { error: "Only an administrator can change the venue name." };
        if (!validAccountName(name)) return { error: "Enter a venue name of up to 120 characters." };
        venue.name = name.trim(); changed();
        return { message: "Venue name saved." };
      },
      requestPassword: async () => ({ message: "Demo only — no password reset email is sent." }),
    };
  }
  return { staff, sessions, devices, commands, activeDevice, activate, clock, now, venue, admin, accountActions,
    snapshot: () => revision,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
