"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCurrency } from "@/lib/currency";

interface ProcurementRow {
  id: number;
  facilityCode: string;
  facilityName: string;
  medicineSku: string;
  medicineName: string;
  supplierName: string;
  leadTimeDays: number;
  minOrderQuantity: number;
  packSize: number;
  unitPrice: number;
  forecastDailyDemand: number;
  leadTimeDemand: number;
  safetyStockUnits: number;
  usableInventory: number;
  confirmedIncomingUnits: number;
  pendingRedistributionInUnits: number;
  approvedRedistributionInUnits: number;
  recommendedQuantityWithoutTransfer: number;
  recommendedQuantityAfterTransfer: number;
  estimatedCostWithoutTransfer: number;
  estimatedCostAfterTransfer: number;
  estimatedSavings: number;
  currencyCode: string;
  urgency: string;
  status: string;
  draftReference: string | null;
}

export default function ProcurementPage() {
  const [items, setItems] = useState<ProcurementRow[]>([]);
  const [summary, setSummary] = useState<{
    currencyCode: string;
    totalCostWithoutTransfer: number;
    totalCostAfterTransfer: number;
    totalSavingsFromRedistribution: number;
    immediateCount: number;
    urgentCount: number;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [userRole, setUserRole] = useState<"ADMIN" | "ANALYST" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [procRes, authRes] = await Promise.all([
        fetch("/api/procurement", { cache: "no-store" }),
        fetch("/api/auth", { cache: "no-store" }),
      ]);
      if (!procRes.ok) {
        throw new Error("Failed to load procurement recommendations.");
      }
      const body = (await procRes.json()) as {
        summary: typeof summary;
        items: ProcurementRow[];
      };
      setSummary(body.summary);
      setItems(body.items);
      if (authRes.ok) {
        const auth = (await authRes.json()) as {
          user: { role: "ADMIN" | "ANALYST" } | null;
        };
        setUserRole(auth.user?.role ?? null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load procurement."
      );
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

  async function handleGenerateDraft() {
    if (selectedIds.length === 0) return;
    setMessage(null);
    const res = await fetch("/api/procurement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recommendationIds: selectedIds,
        reason:
          "Simulated purchase draft generated from Procurement Planner after redistribution accounting.",
      }),
    });
    const body = (await res.json()) as {
      draftReference?: string;
      error?: string;
    };
    if (!res.ok) {
      setMessage(body.error ?? "Failed to generate draft.");
      return;
    }
    setMessage(
      `Simulated purchase draft ${body.draftReference} generated (no real supplier order placed).`
    );
    setSelectedIds([]);
    await loadData();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Procurement Intelligence Planner
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Compares supplier orders required without redistribution vs after
            pending/approved redistribution, respecting MOQ and pack sizes.
            Simulated drafts only — no real orders placed.
          </p>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg border border-[#0f2544] px-3.5 py-2 text-xs font-semibold text-[#0f2544] hover:bg-slate-100"
          >
            Print Purchase Report
          </button>
          {userRole === "ADMIN" && (
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={handleGenerateDraft}
              className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
            >
              Generate Draft ({selectedIds.length})
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="rounded-lg border border-teal-300 bg-teal-50 p-3 text-sm font-medium text-teal-900"
        >
          {message}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Without Redistribution
            </p>
            <p className="mt-2 text-xl font-bold text-[#0f2544]">
              {formatCurrency(
                summary.totalCostWithoutTransfer,
                summary.currencyCode
              )}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              After Redistribution
            </p>
            <p className="mt-2 text-xl font-bold text-teal-700">
              {formatCurrency(
                summary.totalCostAfterTransfer,
                summary.currencyCode
              )}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Estimated Avoidance Savings
            </p>
            <p className="mt-2 text-xl font-bold text-emerald-700">
              {formatCurrency(
                summary.totalSavingsFromRedistribution,
                summary.currencyCode
              )}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Immediate / Urgent Orders
            </p>
            <p className="mt-2 text-xl font-bold text-red-700">
              {summary.immediateCount} imm · {summary.urgentCount} urg
            </p>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Calculating supplier procurement schedule...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold uppercase text-slate-600">
                  {userRole === "ADMIN" && <th className="no-print px-3 py-3">Sel</th>}
                  <th className="px-3 py-3">Facility / SKU</th>
                  <th className="px-3 py-3">Supplier (LT / MOQ / Pack)</th>
                  <th className="px-3 py-3 text-right">Usable / Pending Xfer</th>
                  <th className="px-3 py-3 text-right">Qty (No Xfer)</th>
                  <th className="px-3 py-3 text-right">Qty (After Xfer)</th>
                  <th className="px-3 py-3 text-right">Cost After Xfer</th>
                  <th className="px-3 py-3">Urgency</th>
                  <th className="px-3 py-3">Draft Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    {userRole === "ADMIN" && (
                      <td className="no-print px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.facilityCode} ${row.medicineSku}`}
                          checked={selectedIds.includes(row.id)}
                          disabled={row.recommendedQuantityAfterTransfer <= 0}
                          onChange={(e) => {
                            setSelectedIds((prev) =>
                              e.target.checked
                                ? [...prev, row.id]
                                : prev.filter((id) => id !== row.id)
                            );
                          }}
                        />
                      </td>
                    )}
                    <td className="px-3 py-2.5">
                      <p className="font-bold text-[#0f2544]">
                        {row.facilityCode} · {row.medicineSku}
                      </p>
                      <p className="text-slate-600">{row.medicineName}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      <p className="font-medium">{row.supplierName}</p>
                      <p className="text-slate-500">
                        {row.leadTimeDays}d LT · MOQ {row.minOrderQuantity} · Pack{" "}
                        {row.packSize}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {row.usableInventory} /{" "}
                      <span className="font-semibold text-teal-700">
                        +{row.pendingRedistributionInUnits}p
                      </span>
                      {row.approvedRedistributionInUnits > 0 && (
                        <span className="block text-emerald-700">
                          (+{row.approvedRedistributionInUnits} approved)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold">
                      {row.recommendedQuantityWithoutTransfer}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-teal-700">
                      {row.recommendedQuantityAfterTransfer}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold">
                      {formatCurrency(
                        row.estimatedCostAfterTransfer,
                        row.currencyCode
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge value={row.urgency} />
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge
                        value={row.status}
                        label={row.draftReference ?? "Recommended"}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
