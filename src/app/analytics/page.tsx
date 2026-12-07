"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ConsumptionHistoryChart,
  InventoryProjectionChart,
} from "@/components/ProjectionCharts";
import { StatusBadge } from "@/components/StatusBadge";

interface PredictionItem {
  id: number;
  facilityId: number;
  facilityCode: string;
  facilityName: string;
  medicineId: number;
  medicineSku: string;
  medicineName: string;
  avg7dDemand: number;
  avg28dDemand: number;
  forecastDailyDemand: number;
  demandStdDev: number;
  demandVariabilityCv: number;
  dataCompleteness: number;
  observationCount: number;
  usableInventory: number;
  daysOfCoverage: number | null;
  projectedStockoutDate: string | null;
  reorderPoint: number;
  safetyStockUnits: number;
  riskLevel: string;
  dataConfidence: string;
  explanationFactors: {
    formula: string;
    primaryReason: string;
    confidenceRationale: string;
    reasons: string[];
  };
  projection7d: Array<{
    day: number;
    date: string;
    projectedInventory: number;
    reorderPoint: number;
    safetyStockUnits: number;
  }>;
  projection30d: Array<{
    day: number;
    date: string;
    projectedInventory: number;
    reorderPoint: number;
    safetyStockUnits: number;
  }>;
}

export default function AnalyticsPage() {
  const [items, setItems] = useState<PredictionItem[]>([]);
  const [selected, setSelected] = useState<PredictionItem | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<{
    history30d: Array<{ date: string; quantity: number }>;
    holdoutEvaluation: {
      mae: number;
      rmse: number;
      mapePercent: number | null;
      bias: number;
      sampleCount: number;
      methodologyNote: string;
    };
  } | null>(null);
  const [severity, setSeverity] = useState("");
  const [facilityId, setFacilityId] = useState("");
  const [facilities, setFacilities] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [horizon, setHorizon] = useState<7 | 30>(7);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (detailPair?: { facilityId: number; medicineId: number }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ pageSize: "50" });
        if (severity) params.set("severity", severity);
        if (facilityId) params.set("facilityId", facilityId);
        if (detailPair) {
          params.set("detailFacilityId", String(detailPair.facilityId));
          params.set("detailMedicineId", String(detailPair.medicineId));
        }

        const res = await fetch(`/api/analytics?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Failed to load predictive analytics.");
        }
        const body = (await res.json()) as {
          items: PredictionItem[];
          selectedDetail: typeof selectedDetail;
        };
        setItems(body.items);
        if (detailPair) {
          const matched = body.items.find(
            (i) =>
              i.facilityId === detailPair.facilityId &&
              i.medicineId === detailPair.medicineId
          );
          setSelected(matched ?? body.items[0] ?? null);
        } else {
          setSelected(body.items[0] ?? null);
        }
        setSelectedDetail(body.selectedDetail);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load analytics."
        );
      } finally {
        setLoading(false);
      }
    },
    [severity, facilityId]
  );

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/facilities", { cache: "no-store" });
      if (res.ok) {
        const body = (await res.json()) as {
          items: Array<{ id: number; code: string; name: string }>;
        };
        setFacilities(body.items);
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Predictive Stockout Intelligence
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Weighted daily demand forecast: (0.6 × 7-day avg) + (0.4 × 28-day
            avg), variability CV, confidence classification, and 7d/30d
            projections.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <div>
            <label htmlFor="an-fac" className="sr-only">
              Filter Facility
            </label>
            <select
              id="an-fac"
              value={facilityId}
              onChange={(e) => setFacilityId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Facilities</option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.code} — {f.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="an-sev" className="sr-only">
              Filter Severity
            </label>
            <select
              id="an-sev"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="moderate">Moderate</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {/* Selected Inspection Panel */}
      {selected && (
        <section
          aria-label="Forecast Inspection Panel"
          className="grid grid-cols-1 gap-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-2"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-teal-700">
                  {selected.facilityCode} · {selected.medicineSku}
                </p>
                <h2 className="text-lg font-bold text-[#0f2544]">
                  {selected.facilityName} — {selected.medicineName}
                </h2>
              </div>
              <div className="flex gap-2">
                <StatusBadge value={selected.riskLevel} />
                <StatusBadge
                  value={selected.dataConfidence === "high" ? "approved" : "high"}
                  label={`Conf: ${selected.dataConfidence}`}
                />
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">7d / 28d Avg</dt>
                <dd className="font-bold">
                  {selected.avg7dDemand.toFixed(2)} /{" "}
                  {selected.avg28dDemand.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Weighted Forecast</dt>
                <dd className="font-bold text-teal-700">
                  {selected.forecastDailyDemand.toFixed(2)} / day
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Usable Stock</dt>
                <dd className="font-bold">{selected.usableInventory} units</dd>
              </div>
              <div>
                <dt className="text-slate-500">Coverage Days</dt>
                <dd className="font-bold text-red-700">
                  {selected.daysOfCoverage !== null
                    ? `${selected.daysOfCoverage.toFixed(2)} days`
                    : "Zero Demand"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Stockout Date</dt>
                <dd className="font-mono font-semibold">
                  {selected.projectedStockoutDate ?? "None"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Reorder Pt / Safety</dt>
                <dd className="font-semibold">
                  {selected.reorderPoint} / {selected.safetyStockUnits}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Variability (CV)</dt>
                <dd className="font-semibold">
                  {selected.demandVariabilityCv.toFixed(2)} (σ=
                  {selected.demandStdDev.toFixed(2)})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Completeness</dt>
                <dd className="font-semibold">
                  {Math.round(selected.dataCompleteness * 100)}% (
                  {selected.observationCount} obs)
                </dd>
              </div>
            </dl>

            <div className="mt-4 rounded-lg border border-slate-200 p-3 text-xs">
              <p className="font-bold text-[#0f2544]">
                Why classified as {selected.riskLevel.toUpperCase()} risk:
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-slate-700">
                {selected.explanationFactors.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              <p className="mt-2 text-slate-500">
                Confidence note: {selected.explanationFactors.confidenceRationale}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0f2544]">
                Projected Usable Inventory ({horizon}-Day Horizon)
              </h3>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setHorizon(7)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold ${
                    horizon === 7
                      ? "bg-teal-600 text-white"
                      : "border border-slate-300 text-slate-700"
                  }`}
                >
                  7-Day
                </button>
                <button
                  type="button"
                  onClick={() => setHorizon(30)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold ${
                    horizon === 30
                      ? "bg-teal-600 text-white"
                      : "border border-slate-300 text-slate-700"
                  }`}
                >
                  30-Day
                </button>
              </div>
            </div>

            <InventoryProjectionChart
              data={
                horizon === 7 ? selected.projection7d : selected.projection30d
              }
              reorderPoint={selected.reorderPoint}
              title={`${horizon}-day projected inventory chart`}
            />

            {selectedDetail && (
              <div className="border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#0f2544]">
                    Holdout Backtest (Trailing 7d): MAE=
                    {selectedDetail.holdoutEvaluation.mae.toFixed(2)} · RMSE=
                    {selectedDetail.holdoutEvaluation.rmse.toFixed(2)}
                  </span>
                  <span className="text-slate-500">
                    {selectedDetail.holdoutEvaluation.methodologyNote}
                  </span>
                </div>
                <div className="mt-2">
                  <ConsumptionHistoryChart data={selectedDetail.history30d} />
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Predictions Table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Computing predictive analytics...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <th className="px-4 py-3">Facility</th>
                  <th className="px-4 py-3">Medicine</th>
                  <th className="px-4 py-3 text-right">Usable</th>
                  <th className="px-4 py-3 text-right">7d / 28d</th>
                  <th className="px-4 py-3 text-right">Forecast/d</th>
                  <th className="px-4 py-3 text-right">Coverage</th>
                  <th className="px-4 py-3">Risk</th>
                  <th className="px-4 py-3">Confidence</th>
                  <th className="px-4 py-3">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      selected?.id === row.id
                        ? "bg-teal-50/70"
                        : "hover:bg-slate-50"
                    }
                  >
                    <td className="px-4 py-2.5 font-semibold text-[#0f2544]">
                      {row.facilityCode}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-xs text-slate-500">
                        {row.medicineSku}
                      </span>{" "}
                      {row.medicineName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">
                      {row.usableInventory}
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs text-slate-600">
                      {row.avg7dDemand.toFixed(2)} /{" "}
                      {row.avg28dDemand.toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">
                      {row.forecastDailyDemand.toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">
                      {row.daysOfCoverage !== null
                        ? `${row.daysOfCoverage.toFixed(1)}d`
                        : "∞ (0 demand)"}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge value={row.riskLevel} />
                    </td>
                    <td className="px-4 py-2.5 text-xs uppercase text-slate-600">
                      {row.dataConfidence}
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(row);
                          void loadAnalytics({
                            facilityId: row.facilityId,
                            medicineId: row.medicineId,
                          });
                        }}
                        className="rounded border border-teal-700 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
