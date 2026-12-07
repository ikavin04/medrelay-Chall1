"use client";

import {
  Activity,
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Clock,
  GitCompareArrows,
  LayoutDashboard,
  LogIn,
  LogOut,
  MapPin,
  Menu,
  Package,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/lib/use-focus-trap";

export interface SessionUser {
  userId: number;
  email: string;
  fullName: string;
  role: "ADMIN" | "ANALYST";
  expiresAt: string;
}

const NAV_ITEMS = [
  { href: "/", label: "Command Center", icon: LayoutDashboard },
  { href: "/facilities", label: "Facility Management", icon: Building2 },
  { href: "/inventory", label: "Medicine Inventory", icon: Package },
  { href: "/analytics", label: "Predictive Analytics", icon: Activity },
  { href: "/expiry", label: "Expiry Intelligence", icon: Clock },
  { href: "/redistribution", label: "Redistribution Planner", icon: GitCompareArrows },
  { href: "/procurement", label: "Procurement Planner", icon: ShoppingCart },
  { href: "/ai-insights", label: "AI Decision Intelligence", icon: Sparkles },
  { href: "/network-map", label: "Supply Network Map", icon: MapPin },
  { href: "/audit", label: "Approval & Audit Center", icon: ClipboardCheck },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [email, setEmail] = useState("admin@medrelay.local");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const authDialogRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const restoreMobileFocusRef = useRef(true);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const openAuthModal = useCallback(() => {
    setAuthModalOpen(true);
  }, []);

  const closeMobileDrawer = useCallback((restore = true) => {
    restoreMobileFocusRef.current = restore;
    setMobileOpen(false);
  }, []);

  useFocusTrap({
    isOpen: authModalOpen,
    containerRef: authDialogRef,
    initialFocusRef: emailInputRef,
    onClose: closeAuthModal,
  });

  useFocusTrap({
    isOpen: mobileOpen,
    containerRef: sidebarRef,
    initialFocusRef: mobileCloseBtnRef,
    onClose: () => closeMobileDrawer(true),
    shouldRestoreFocus: () => restoreMobileFocusRef.current,
  });

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          authenticated: boolean;
          user: SessionUser | null;
        };
        setUser(data.user);
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        authenticated?: boolean;
        user?: SessionUser;
        error?: string;
      };
      if (!res.ok) {
        setAuthError(data.error ?? "Authentication failed.");
        return;
      }
      setUser(data.user ?? null);
      setPassword("");
      setAuthModalOpen(false);
      window.dispatchEvent(new CustomEvent("medrelay:auth-changed"));
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth", { method: "DELETE" });
    setUser(null);
    window.dispatchEvent(new CustomEvent("medrelay:auth-changed"));
  }

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900 lg:flex">
      {/* Skip to main content link for keyboard users */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-teal-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* Mobile drawer backdrop */}
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={() => closeMobileDrawer(true)}
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        ref={sidebarRef}
        tabIndex={-1}
        aria-label="Primary Navigation"
        className={`no-print fixed inset-y-0 left-0 z-40 w-72 transform bg-[#0f2544] text-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-full flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-6 w-6 text-teal-400" aria-hidden="true" />
                  <span className="text-lg font-bold tracking-tight">MEDRELAY</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-300">
                  Predictive Supply Intelligence
                </p>
              </div>
              <button
                ref={mobileCloseBtnRef}
                type="button"
                onClick={() => closeMobileDrawer(true)}
                aria-label="Close navigation menu"
                className="rounded-md p-1.5 text-slate-300 hover:bg-white/10 lg:hidden"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="mt-3 space-y-1 px-3" aria-label="MEDRELAY Modules">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => closeMobileDrawer(false)}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? "bg-teal-700 text-white shadow-sm"
                        : "text-slate-200 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-white/10 p-4 text-xs">
            {user ? (
              <div className="space-y-2">
                <div className="rounded-lg bg-white/10 p-2.5">
                  <p className="font-semibold text-white">{user.fullName}</p>
                  <p className="text-slate-300">{user.email}</p>
                  <span className="mt-1 inline-block rounded bg-teal-500/20 px-2 py-0.5 font-semibold text-teal-200">
                    ROLE: {user.role}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/20 px-3 py-2 font-medium text-white hover:bg-white/10"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 font-semibold text-white hover:bg-teal-800"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign In (Admin / Analyst)
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-md border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-950">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  <strong>SYNTHETIC DATA DEMONSTRATION</strong> — Simulated inventory only. All transfer &amp; procurement decisions require authorized human approval.
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs">
              {user ? (
                <span className="rounded-full bg-[#0f2544] px-3 py-1 font-semibold text-white">
                  {user.role}: {user.email}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="rounded-md border border-teal-700 px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-50"
                >
                  Admin / Analyst Sign In
                </button>
              )}
            </div>
          </div>
        </header>

        <main id="main-content" className="flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>

      {/* Sign In Modal */}
      {authModalOpen && (
        <div
          ref={authDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 id="auth-dialog-title" className="text-lg font-bold text-[#0f2544]">
                MEDRELAY Role Authentication
              </h2>
              <button
                type="button"
                onClick={closeAuthModal}
                aria-label="Close sign in dialog"
                className="rounded p-1 text-slate-600 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleLogin} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-slate-700"
                >
                  Email Address
                </label>
                <input
                  ref={emailInputRef}
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              {authError && (
                <p role="alert" className="rounded bg-red-50 p-2 text-xs font-medium text-red-800">
                  {authError}
                </p>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold text-[#0f2544]">
                  Server-Enforced Role Authentication (RBAC):
                </p>
                <p className="mt-1">
                  All 10 exploration screens, forecasts, AI briefings, and audit
                  logs are publicly inspectable without signing in.{" "}
                  <code className="font-mono">ADMIN</code> or{" "}
                  <code className="font-mono">ANALYST</code> credentials are
                  provisioned securely via server environment variables during
                  seeding for mutating workflow verification.
                </p>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeAuthModal}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={authBusy}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {authBusy ? "Signing in..." : "Sign In"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
