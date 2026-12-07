"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";

interface AuditRecord {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  actorEmail: string | null;
  actorName: string;
  actorRole: string | null;
  reason: string;
  previousState: unknown;
  newState: unknown;
  createdAt: string;
}

interface MovementRecord {
  id: number;
  facilityCode: string;
  medicineSku: string;
  movementType: string;
  quantityDelta: number;
  onHandAfter: number;
  reservedAfter: number;
  usableAfter: number;
  referenceId: string | null;
  actorEmail: string | null;
  createdAt: string;
}

export default function AuditCenterPage() {
  const [audits, setAudits] = useState<AuditRecord[]>([]);
  const [movements, setMovements] = useState<MovementRecord[]>([]);
  const [userRole, setUserRole] = useState<"ADMIN" | "ANALYST" | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [auditRes, authRes] = await Promise.all([
        fetch("/api/audit?page=1&pageSize=40", { cache: "no-store" }),
        fetch("/api/auth", { cache: "no-store" }),
      ]);
      if (auditRes.ok) {
        const body = (await auditRes.json()) as {
          auditLogs: AuditRecord[];
          movements: MovementRecord[];
        };
        setAudits(body.auditLogs);
        setMovements(body.movements);
      }
      if (authRes.ok) {
        const auth = (await authRes.json()) as {
          user: { role: "ADMIN" | "ANALYST" } | null;
        };
        setUserRole(auth.user?.role ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const onAuth = () => void loadData();
    window.addEventListener("medrelay:auth-changed", onAuth);
    return () => window.removeEventListener("medrelay:auth-changed", onAuth);
  }, [loadData]);

  async function handleResetDemoData() {
    setResetBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/demo/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason:
            "Administrator triggered Reset Demo Data from Approval & Audit Center.",
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setStatusMsg(body.error ?? "Failed to reset demo data.");
        return;
      }
      setStatusMsg(
        "Synthetic demonstration dataset restored to initial baseline and logged to audit trail."
      );
      await loadData();
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Approval &amp; Audit Center
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Database-enforced append-only audit log (PostgreSQL{" "}
            <code className="font-mono text-xs">BEFORE UPDATE OR DELETE</code>{" "}
            trigger) and immutable stock movement ledger.
          </p>
        </div>

        {userRole === "ADMIN" && (
          <button
            type="button"
            disabled={resetBusy}
            onClick={handleResetDemoData}
            className="rounded-lg border border-red-700 bg-white px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
          >
            {resetBusy ? "Resetting Demo..." : "Reset Demo Data"}
          </button>
        )}
      </div>

      {statusMsg && (
        <div
          role="status"
          className="rounded-lg border border-teal-300 bg-teal-50 p-3 text-sm font-medium text-teal-900"
        >
          {statusMsg}
        </div>
      )}

      {/* Audit Logs */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-[#0f2544]">
          Immutable Decision Audit Log
        </h2>
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading audit logs...</div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Entity</th>
                  <th className="py-2 pr-3">Actor / Role</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2">Before / After Snapshot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audits.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="py-2.5 pr-3 font-mono text-slate-500">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge value="approved" label={a.action} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#0f2544]">
                      {a.entityId}
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-medium">
                        {a.actorEmail ?? a.actorName}
                      </p>
                      <p className="text-slate-500">{a.actorRole ?? "SYSTEM"}</p>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{a.reason}</td>
                    <td className="py-2.5 font-mono text-[11px] text-slate-600">
                      {a.newState
                        ? JSON.stringify(a.newState).slice(0, 140)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Inventory Movement Ledger */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-[#0f2544]">
          Append-Only Inventory Movements Ledger (Latest 100)
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Facility / SKU</th>
                <th className="py-2 pr-3 text-right">Delta</th>
                <th className="py-2 pr-3 text-right">On-Hand After</th>
                <th className="py-2 pr-3 text-right">Usable After</th>
                <th className="py-2">Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-3 font-mono text-slate-500">
                    {new Date(m.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2 pr-3 font-mono font-semibold">
                    {m.movementType}
                  </td>
                  <td className="py-2 pr-3">
                    {m.facilityCode} · {m.medicineSku}
                  </td>
                  <td
                    className={`py-2 pr-3 text-right font-bold ${
                      m.quantityDelta < 0
                        ? "text-red-700"
                        : "text-emerald-700"
                    }`}
                  >
                    {m.quantityDelta > 0
                      ? `+${m.quantityDelta}`
                      : m.quantityDelta}
                  </td>
                  <td className="py-2 pr-3 text-right">{m.onHandAfter}</td>
                  <td className="py-2 pr-3 text-right font-semibold text-teal-700">
                    {m.usableAfter}
                  </td>
                  <td className="py-2 font-mono text-slate-600">
                    {m.referenceId ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
