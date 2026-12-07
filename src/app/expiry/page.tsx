"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCurrency } from "@/lib/currency";

interface ExpiryRow {
  id: number;
  batchNumber: string;
  facilityCode: string;
  facilityName: string;
  medicineSku: string;
  medicineName: string;
  expiryDate: string;
  daysToExpiry: number;
  usableQuantity: number;
  expectedConsumptionBeforeExpiry: number;
  expectedUnconsumedUnits: number;
  potentialWastageValue: number;
  currencyCode: string;
  redistributionEligibleUnits: number;
  riskWindow: string;
}

export default function ExpiryPage() {
  const [items, setItems] = useState<ExpiryRow[]>([]);
  const [summary, setSummary] = useState<{
    expiring7dCount: number;
    expiring30dCount: number;
    totalExpectedUnconsumedUnits: number;
    totalPotentialWastageValue: number;
    totalRedistributionEligibleUnits: number;
    currencyCode: string;
  } | null>(null);
  const [windowFilter, setWindowFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (windowFilter) params.set("window", windowFilter);
      const res = await fetch(`/api/expiry?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error("Failed to load expiry intelligence.");
      }
      const body = (await res.json()) as {
        summary: typeof summary;
        items: ExpiryRow[];
      };
      setSummary(body.summary);
      setItems(body.items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load expiry data."
      );
    } finally {
      setLoading(false);
    }
  }, [windowFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            FEFO Expiry Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            First-Expiry, First-Out batch consumption simulation evaluating
            expected local consumption before expiry vs true unconsumed wastage
            risk.
          </p>
        </div>

        <div>
          <label
            htmlFor="exp-window"
            className="mr-2 text-xs font-semibold text-slate-600"
          >
            Window:
          </label>
          <select
            id="exp-window"
            value={windowFilter}
            onChange={(e) => setWindowFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Batches</option>
            <option value="7d">Expiring &lt;= 7 Days</option>
            <option value="30d">Expiring 8–30 Days</option>
            <option value="safe">Safe (&gt; 30 Days)</option>
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 border-l-4 border-l-red-600 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Expiring &lt;= 7 Days
            </p>
            <p className="mt-2 text-2xl font-bold text-[#0f2544]">
              {summary.expiring7dCount} batches
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 border-l-4 border-l-amber-500 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Expiring &lt;= 30 Days
            </p>
            <p className="mt-2 text-2xl font-bold text-[#0f2544]">
              {summary.expiring30dCount} batches
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#0f2544] bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Projected Unconsumed Units
            </p>
            <p className="mt-2 text-2xl font-bold text-[#0f2544]">
              {summary.totalExpectedUnconsumedUnits} units
            </p>
            <p className="text-xs text-slate-500">
              Wastage exposure:{" "}
              {formatCurrency(
                summary.totalPotentialWastageValue,
                summary.currencyCode
              )}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 border-l-4 border-l-teal-600 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Redistribution Eligible
            </p>
            <p className="mt-2 text-2xl font-bold text-teal-700">
              {summary.totalRedistributionEligibleUnits} units
            </p>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Running FEFO expiry simulation...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Facility</th>
                  <th className="px-4 py-3">Medicine</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3 text-right">Usable</th>
                  <th className="px-4 py-3 text-right">Expected Consumed</th>
                  <th className="px-4 py-3 text-right">Unconsumed Risk</th>
                  <th className="px-4 py-3 text-right">Wastage Value</th>
                  <th className="px-4 py-3">Window</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.slice(0, 60).map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold">
                      {row.batchNumber}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[#0f2544]">
                      {row.facilityCode}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-xs text-slate-500">
                        {row.medicineSku}
                      </span>{" "}
                      {row.medicineName}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {row.expiryDate} ({row.daysToExpiry}d)
                    </td>
                    <td className="px-4 py-2.5 text-right">{row.usableQuantity}</td>
                    <td className="px-4 py-2.5 text-right text-emerald-700">
                      {row.expectedConsumptionBeforeExpiry}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-red-700">
                      {row.expectedUnconsumedUnits}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {formatCurrency(row.potentialWastageValue, row.currencyCode)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge value={row.riskWindow} />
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
