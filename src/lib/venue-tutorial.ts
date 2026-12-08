export const venueTutorialSteps = [
  { id: "employee", label: "Add employee", destination: "staff" },
  { id: "kiosk", label: "Set up kiosk", destination: "kiosks" },
  { id: "clock_in", label: "Employee clocked in", destination: "clock" },
  { id: "clock_out", label: "Employee clocked out", destination: "clock" },
  { id: "add_session", label: "Add a session", destination: "timesheets" },
  { id: "edit_session", label: "Edit a session", destination: "timesheets" },
  { id: "void_session", label: "Void a session", destination: "timesheets" },
  { id: "export_report", label: "Export report", destination: "reports" },
] as const;

export type VenueTutorialState = {
  steps: string[];
  minimized: boolean;
  dismissed: boolean;
};
export type VenueTutorialResult = { state?: VenueTutorialState | null; error?: string };
