"use client";

import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { createDemoWorkspace } from "@/lib/demo-workspace";
import { WorkspaceCommandsContext } from "@/components/workspace-commands";

const Context = createContext<ReturnType<typeof createDemoWorkspace> | null>(null);

export function DemoProvider({ children }: { children: React.ReactNode }) {
  const [workspace] = useState(createDemoWorkspace);
  return <Context.Provider value={workspace}><WorkspaceCommandsContext.Provider value={workspace.commands}>
    {children}
  </WorkspaceCommandsContext.Provider></Context.Provider>;
}

export function useDemo() {
  const workspace = useContext(Context);
  if (!workspace) throw new Error("Missing demo workspace");
  useSyncExternalStore(workspace.subscribe, workspace.snapshot, workspace.snapshot);
  return workspace;
}
