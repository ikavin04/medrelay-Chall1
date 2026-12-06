"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useState } from "react";
import { RiskBreakdownChart } from "@/components/ProjectionCharts";
import { StatusBadge } from "@/components/StatusBadge";
import { formatCurrency } from "@/lib/currency";

interface DashboardPayload {
  currencyCode: string;
  kpis: {
    totalFacilities: number;
    totalMedicinesMonitored: number;
    criticalStockoutAlerts: number;
    highRiskMedicineCount: number;
    approachingExpiryBatches: number;
    availableRedistributionOpportunities: number;
    estimatedProcurementWithoutTransfer: number;
    estimatedProcurementAfterTransfer: number;
  };
  riskBreakdown: Array<{ level: string; count: number }>;
  topCriticalAlerts: Array<{
    facilityId: number;
    facilityCode: string;
    facilityName: string;
    medicineId: number;
    medicineSku: string;
    medicineName: string;
    usableInventory: number;
    forecastDailyDemand: number;
    daysOfCoverage: number | null;
    projectedStockoutDate: string | null;
    riskLevel: string;
  }>;
  challengeHighlight: {
    facilityA: string;
    medicineX: string;
    usableInventory: number;
    daysOfCoverage: number | null;
    riskLevel: string;
    proposalCode: string | null;
    proposalStatus: string | null;
    proposedQuantity: number | null;
  } | null;
  recentDecisions: Array<{
    id: number;
    entityType: string;
    entityId: string;
    action: string;
    actorRole: string | null;
    reason: string;
    createdAt: string;
  }>;
  filterOptions: {
    facilities: Array<{ id: number; code: string; name: string }>;
    medicines: Array<{ id: number; sku: string; name: string }>;
  };
}

export default function CommandCenterPage() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [facilityId, setFacilityId] = useState("");
  const [medicineId, setMedicineId] = useState("");
  const [severity, setSeverity] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (facilityId) params.set("facilityId", facilityId);
      if (medicineId) params.set("medicineId", medicineId);
      if (severity) params.set("severity", severity);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);

      const res = await fetch(`/api/dashboard?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? "Failed to fetch dashboard data.");
      }
      setData((await res.json()) as DashboardPayload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load Command Center."
      );
    } finally {
      setLoading(false);
    }
  }, [facilityId, medicineId, severity, dateFrom, dateTo]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Executive Supply Command Center
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Real-time network stockout risk, FEFO expiry alerts, redistribution
            opportunities, and procurement posture across simulated facilities.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/redistribution"
            className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
          >
            Review Proposals
          </Link>
          <Link
            href="/audit"
            className="rounded-lg border border-[#0f2544] px-4 py-2 text-sm font-semibold text-[#0f2544] hover:bg-slate-100"
          >
            Audit Center
          </Link>
        </div>
      </div>

      {/* Filters */}
      <section
        aria-label="Dashboard Filters"
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="dash-facility"
              className="block text-xs font-semibold text-slate-600"
            >
              Facility
            </label>
            <select
              id="dash-facility"
              value={facilityId}
              onChange={(e) => setFacilityId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
            >
              <option value="">All Facilities (12)</option>
              {data?.filterOptions.facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.code} — {f.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="dash-medicine"
              className="block text-xs font-semibold text-slate-600"
            >
              Medicine
            </label>
            <select
              id="dash-medicine"
              value={medicineId}
              onChange={(e) => setMedicineId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
            >
              <option value="">All Medicines (48)</option>
              {data?.filterOptions.medicines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.sku} — {m.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="dash-severity"
              className="block text-xs font-semibold text-slate-600"
            >
              Severity
            </label>
            <select
              id="dash-severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
            >
              <option value="">All Risk Tiers</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="moderate">Moderate</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="dash-date-from"
              className="block text-xs font-semibold text-slate-600"
            >
              Stockout From
            </label>
            <input
              id="dash-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="dash-date-to"
              className="block text-xs font-semibold text-slate-600"
            >
              Stockout To
            </label>
            <input
              id="dash-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
            />
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900"
        >
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white p-5"
            />
          ))}
        </div>
      ) : data ? (
        <>
          {/* Challenge Demonstration Banner */}
          {data.challengeHighlight && (
            <section
              aria-label="Primary Challenge Scenario Highlight"
              className="rounded-xl border border-teal-200 bg-[#0f2544] p-5 text-white shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-300">
                    Live Scenario Spotlight — Facility A &amp; Medicine X
                  </p>
                  <h2 className="mt-1 text-lg font-bold">
                    {data.challengeHighlight.facilityA} ·{" "}
                    {data.challengeHighlight.medicineX}
                  </h2>
                  <p className="mt-1 text-sm text-slate-200">
                    Usable Stock:{" "}
                    <strong>{data.challengeHighlight.usableInventory} units</strong>{" "}
                    · Coverage:{" "}
                    <strong>
                      {data.challengeHighlight.daysOfCoverage !== null
                        ? `${data.challengeHighlight.daysOfCoverage.toFixed(1)} days`
                        : "N/A"}
                    </strong>{" "}
                    · Risk:{" "}
                    <span className="font-semibold uppercase text-teal-300">
                      {data.challengeHighlight.riskLevel}
                    </span>
                    {data.challengeHighlight.proposalCode && (
                      <>
                        {" "}
                        · Proposal{" "}
                        <span className="font-mono text-teal-200">
                          {data.challengeHighlight.proposalCode}
                        </span>{" "}
                        ({data.challengeHighlight.proposedQuantity} units,{" "}
                        {data.challengeHighlight.proposalStatus})
                      </>
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link
                    href="/analytics"
                    className="rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    Inspect Forecast
                  </Link>
                  <Link
                    href="/redistribution"
                    className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-500"
                  >
                    Open Redistribution
                  </Link>
                </div>
              </div>
            </section>
          )}

          {/* 8 KPI Cards */}
          <section
            aria-label="Executive KPIs"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <KpiCard
              label="Healthcare Facilities"
              value={String(data.kpis.totalFacilities)}
              hint="Active simulated network nodes"
            />
            <KpiCard
              label="Medicine SKUs Monitored"
              value={String(data.kpis.totalMedicinesMonitored)}
              hint="Essential & cold-chain formulary"
            />
            <KpiCard
              label="Critical Stockout Alerts"
              value={String(data.kpis.criticalStockoutAlerts)}
              hint="<= 5 days projected coverage"
              tone="critical"
            />
            <KpiCard
              label="High-Risk Inventory"
              value={String(data.kpis.highRiskMedicineCount)}
              hint="5–10 days coverage window"
              tone="warn"
            />
            <KpiCard
              label="Approaching Expiry Batches"
              value={String(data.kpis.approachingExpiryBatches)}
              hint="Within 7d / 30d FEFO window"
            />
            <KpiCard
              label="Redistribution Opportunities"
              value={String(data.kpis.availableRedistributionOpportunities)}
              hint="Pending constraint-checked transfers"
              tone="teal"
            />
            <KpiCard
              label="Est. Procurement (No Transfer)"
              value={formatCurrency(
                data.kpis.estimatedProcurementWithoutTransfer,
                data.currencyCode
              )}
              hint={`After transfer: ${formatCurrency(data.kpis.estimatedProcurementAfterTransfer, data.currencyCode)}`}
            />
            <KpiCard
              label="Recent Audit Actions"
              value={String(data.recentDecisions.length)}
              hint="Tracked administrative & seed events"
            />
          </section>

          {/* Charts + Critical Table */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold text-[#0f2544]">
                Risk Tier Distribution
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Facility-medicine pairs by predicted coverage severity
              </p>
              <div className="mt-4">
                <RiskBreakdownChart data={data.riskBreakdown} />
              </div>
              <table className="mt-3 w-full text-xs">
                <caption className="sr-only">
                  Risk tier distribution summary
                </caption>
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-1">Tier</th>
                    <th className="py-1 text-right">Pairs</th>
                  </tr>
                </thead>
                <tbody>
                  {data.riskBreakdown.map((r) => (
                    <tr key={r.level} className="border-b border-slate-100">
                      <td className="py-1 font-medium capitalize">{r.level}</td>
                      <td className="py-1 text-right font-semibold">{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-[#0f2544]">
                    Top Critical Stockout Alerts
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Lowest projected days of usable inventory coverage
                  </p>
                </div>
                <Link
                  href="/analytics"
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Full Forecast View →
                </Link>
              </div>

              {data.topCriticalAlerts.length === 0 ? (
                <p className="mt-6 rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">
                  No critical stockout alerts match the selected filters.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                        <th className="py-2 pr-3">Facility</th>
                        <th className="py-2 pr-3">Medicine</th>
                        <th className="py-2 pr-3 text-right">Usable</th>
                        <th className="py-2 pr-3 text-right">Demand/d</th>
                        <th className="py-2 pr-3 text-right">Coverage</th>
                        <th className="py-2">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.topCriticalAlerts.map((item) => (
                        <tr
                          key={`${item.facilityId}-${item.medicineId}`}
                          className="hover:bg-slate-50"
                        >
                          <td className="py-2.5 pr-3 font-medium text-[#0f2544]">
                            {item.facilityCode}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="font-mono text-xs text-slate-500">
                              {item.medicineSku}
                            </span>{" "}
                            <span className="text-slate-800">
                              {item.medicineName}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold">
                            {item.usableInventory}
                          </td>
                          <td className="py-2.5 pr-3 text-right text-slate-600">
                            {item.forecastDailyDemand.toFixed(2)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold text-red-700">
                            {item.daysOfCoverage !== null
                              ? `${item.daysOfCoverage.toFixed(1)}d`
                              : "N/A"}
                          </td>
                          <td className="py-2.5">
                            <StatusBadge value={item.riskLevel} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Recent Decisions */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0f2544]">
                Recent Decisions &amp; System Events
              </h2>
              <Link
                href="/audit"
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                Open Full Audit Trail →
              </Link>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Entity</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentDecisions.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2 pr-3 font-mono text-xs text-slate-500">
                        {new Date(d.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-[#0f2544]">
                        {d.action}
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs">
                        {d.entityId}
                      </td>
                      <td className="py-2 pr-3 text-xs">
                        {d.actorRole ?? "SYSTEM"}
                      </td>
                      <td className="py-2 text-slate-700">{d.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "default" | "critical" | "warn" | "teal";
}) {
  const accent =
    tone === "critical"
      ? "border-l-4 border-l-red-600"
      : tone === "warn"
        ? "border-l-4 border-l-amber-500"
        : tone === "teal"
          ? "border-l-4 border-l-teal-600"
          : "border-l-4 border-l-[#0f2544]";

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${accent}`}
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-2xl font-bold text-[#0f2544]">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </div>
  );
}
