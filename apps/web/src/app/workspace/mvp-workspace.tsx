
"use client";

import { useEffect, useState } from "react";
import { LiveWorkspaceEntry } from "@/components/live-workspace";

export function MVPWorkspace() {
  const [workspaceId, setWorkspace] = useState<string>();
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/mvp/session", { cache: "no-store", signal: controller.signal })
      .then(async (result) => {
        if (result.status === 401) { setSignedOut(true); return; }
        if (!result.ok) throw new Error("Gateway unavailable");
        const value = await result.json();
        if (typeof value.workspaceId !== "string" || !value.workspaceId) throw new Error("Invalid workspace");
        setWorkspace(value.workspaceId);
      }).catch(() => { if (!controller.signal.aborted) setError("Open this page through the local SkillConnect gateway."); });
    return () => controller.abort();
  }, []);

  async function signOut() {
    try {
      const result = await fetch("/api/mvp/logout", { method: "POST" });
      if (!result.ok) throw new Error("Sign-out failed");
      window.location.replace("/login");
    } catch {
      setError("Could not sign out. Please retry.");
    }
  }

  if (workspaceId) return <LiveWorkspaceEntry access={{ status: "ready", workspaceId, realtime: "gateway-ready" }}
    signOut={signOut} signOutError={error} />;
  if (signedOut) return <LiveWorkspaceEntry access={{ status: "login-required" }} />;
  return <main className="live-gate"><p role="status">{error || "Checking employee session…"}</p></main>;
}

