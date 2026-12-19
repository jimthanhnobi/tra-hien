"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Auth } from "../../lib/api";

const WorkspaceAuthContext = createContext<Auth | null>(null);

export function WorkspaceAuthProvider({
  auth,
  children
}: {
  auth: Auth;
  children: ReactNode;
}) {
  return (
    <WorkspaceAuthContext.Provider value={auth}>
      {children}
    </WorkspaceAuthContext.Provider>
  );
}

export function useWorkspaceAuth(): Auth {
  const auth = useContext(WorkspaceAuthContext);
  if (!auth) {
    throw new Error("WorkspaceAuthProvider required");
  }
  return auth;
}

export function useOptionalWorkspaceAuth(): Auth | null {
  return useContext(WorkspaceAuthContext);
}
