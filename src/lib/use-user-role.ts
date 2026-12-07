"use client";

import { useEffect, useState } from "react";

export type SessionRole = "ADMIN" | "ANALYST" | null;

/**
 * Tracks the currently authenticated session role and stays synchronized
 * with login/logout events dispatched by AppShell.
 */
export function useUserRole(): SessionRole {
  const [role, setRole] = useState<SessionRole>(null);

  useEffect(() => {
    let active = true;

    async function refreshRole() {
      try {
        const res = await fetch("/api/auth", { cache: "no-store" });
        if (!res.ok || !active) return;
        const body = (await res.json()) as {
          user: { role: "ADMIN" | "ANALYST" } | null;
        };
        if (active) {
          setRole(body.user?.role ?? null);
        }
      } catch {
        // Ignore transient session lookup error
      }
    }

    void refreshRole();
    const onAuthChange = () => void refreshRole();
    window.addEventListener("medrelay:auth-changed", onAuthChange);
    return () => {
      active = false;
      window.removeEventListener("medrelay:auth-changed", onAuthChange);
    };
  }, []);

  return role;
}
