"use client";

import React, { useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";

interface FacilityOverview {
  id: number;
  code: string;
  name: string;
  region: string;
  facilityType: string;
  latitude: number;
  longitude: number;
  hasColdChain: boolean;
  storageCapacityUnits: number;
  contactRole: string;
  batchCount: number;
  skusMonitored: number;
  totalOnHand: number;
  totalReserved: number;
  totalUsable: number;
  totalIncoming: number;
  criticalCount: number;
  highRiskCount: number;
  expiringSoonCount: number;
}

export default function FacilitiesPage() {
  const [items, setItems] = useState<FacilityOverview[]>([]);
  const [coldFilter, setColdFilter] = useState<"all" | "cold" | "no_cold">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/facilities", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load facilities.");
        const body = (await res.json()) as { items: FacilityOverview[] };
        setItems(body.items);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Error loading facilities.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const filtered = items.filter((f) => {
    if (coldFilter === "cold") return f.hasColdChain;
    if (coldFilter === "no_cold") return !f.hasColdChain;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Facility Management
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Simulated network of hospitals, regional depots, and primary health
            centers with storage capacity and cold-chain readiness.
          </p>
        </div>

        <div>
          <label
            htmlFor="cold-filter"
            className="mr-2 text-xs font-semibold text-slate-600"
          >
            Cold-Chain Filter:
          </label>
          <select
            id="cold-filter"
            value={coldFilter}
            onChange={(e) =>
              setColdFilter(e.target.value as "all" | "cold" | "no_cold")
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Facilities ({items.length})</option>
            <option value="cold">Cold-Chain Enabled</option>
            <option value="no_cold">Ambient Only (No Cold-Chain)</option>
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl bg-white" />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((f) => (
            <article
              key={f.id}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-bold text-teal-700">
                    {f.code}
                  </span>
                  <h2 className="text-base font-bold text-[#0f2544]">{f.name}</h2>
                  <p className="text-xs text-slate-500">
                    {f.facilityType} · {f.region}
                  </p>
                </div>
                <StatusBadge
                  value={f.hasColdChain ? "approved" : "high"}
                  label={f.hasColdChain ? "Cold-Chain" : "Ambient Only"}
                />
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
                <div>
                  <dt className="text-slate-500">Usable / On-Hand</dt>
                  <dd className="font-bold text-[#0f2544]">
                    {f.totalUsable} / {f.totalOnHand}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Reserved / Incoming</dt>
                  <dd className="font-semibold text-slate-700">
                    {f.totalReserved} / {f.totalIncoming}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">SKUs / Batches</dt>
                  <dd className="font-semibold text-slate-700">
                    {f.skusMonitored} / {f.batchCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Critical / Expiring</dt>
                  <dd className="font-semibold text-red-700">
                    {f.criticalCount} crit · {f.expiringSoonCount} exp
                  </dd>
                </div>
              </dl>

              <p className="mt-3 text-xs text-slate-500">
                Capacity: {f.storageCapacityUnits.toLocaleString()} units ·
                Lead: {f.contactRole}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
