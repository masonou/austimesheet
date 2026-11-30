"use client";

import { createContext, useContext } from "react";
import { createEmployee, manageLogin, setEmployeeActive } from "@/app/workspace/employee-actions";
import { assignPin, revealPin, renameEmployee, renameDevice, deleteDevice } from "@/app/workspace/kiosk-actions";
import { changeSession, sessionHistory } from "@/app/workspace/session-actions";

const liveCommands = {
  createEmployee, manageLogin, setEmployeeActive, assignPin, revealPin,
  renameEmployee, renameDevice, deleteDevice, changeSession, sessionHistory,
};
export type WorkspaceCommands = typeof liveCommands;
export const WorkspaceCommandsContext = createContext(liveCommands);
export const useWorkspaceCommands = () => useContext(WorkspaceCommandsContext);

export function adminPath(org: string) {
  return org === "demo" ? "/preview/admin" : "/workspace/" + org + "/admin";
}
