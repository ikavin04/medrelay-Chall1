"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import {
  type MapLink,
  type MapNode,
  SupplyMapCanvas,
} from "@/components/SupplyMapCanvas";

export default function NetworkMapPage() {
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [links, setLinks] = useState<MapLink[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [userRole, setUserRole] = useState<"ADMIN" | "ANALYST" | null>(null);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMap = useCallback(async () => {
    setError(null);
    try {
      const [routeRes, authRes] = await Promise.all([
        fetch("/api/routes", { cache: "no-store" }),
        fetch("/api/auth", { cache: "no-store" }),
      ]);
      if (!routeRes.ok) {
        throw new Error("Failed to load supply network map routes.");
      }
      const body = (await routeRes.json()) as {
        nodes: MapNode[];
        links: MapLink[];
      };
      setNodes(body.nodes);
      setLinks(body.links);
      setSelectedId((prev) => prev ?? body.nodes[0]?.id ?? null);
      if (authRes.ok) {
        const auth = (await authRes.json()) as {
          user: { role: "ADMIN" | "ANALYST" } | null;
        };
        setUserRole(auth.user?.role ?? null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load network map."
      );
    }
  }, []);

  useEffect(() => {
    void loadMap();
  }, [loadMap]);

  async function refreshPrimaryRoute() {
    setRefreshMsg(null);
    const res = await fetch("/api/routes", { method: "POST" });
    const body = (await res.json()) as {
      refreshedPair?: string;
      route?: { source: string; distanceKm: number; estimatedDurationMinutes: number };
      error?: string;
    };
    if (!res.ok) {
      setRefreshMsg(body.error ?? "Failed to refresh route.");
      return;
    }
    setRefreshMsg(
      `Refreshed ${body.refreshedPair}: ${body.route?.distanceKm} km, ${body.route?.estimatedDurationMinutes} min (source: ${body.route?.source}).`
    );
    await loadMap();
  }

  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Supply Network Map
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Geospatial facility positions, critical risk sites, donor depots,
            and proposed transfer routes. Route estimates clearly indicate
            Google Routes API vs simulated deterministic fallback.
          </p>
        </div>

        {userRole === "ADMIN" && (
          <button
            type="button"
            onClick={refreshPrimaryRoute}
            className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
          >
            Refresh FAC-B → FAC-A Route
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {refreshMsg && (
        <p role="status" className="rounded-lg bg-teal-50 p-3 text-xs font-medium text-teal-900">
          {refreshMsg}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <SupplyMapCanvas
            nodes={nodes}
            links={links}
            selectedFacilityId={selectedId}
            onSelectFacility={setSelectedId}
          />
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-red-600" />
              Critical Risk Facility
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-amber-600" />
              High Risk Facility
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-teal-600" />
              Eligible Donor Depot
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-blue-900" />
              Healthy Facility
            </span>
          </div>
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-bold text-[#0f2544]">
            Selected Facility Node
          </h2>
          {selectedNode ? (
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-teal-700">
                  {selectedNode.code}
                </span>
                <StatusBadge value={selectedNode.nodeStatus} />
              </div>
              <p className="font-bold text-[#0f2544]">{selectedNode.name}</p>
              <p className="text-xs text-slate-600">
                Region: {selectedNode.region} · Coordinates:{" "}
                {selectedNode.latitude.toFixed(4)},{" "}
                {selectedNode.longitude.toFixed(4)}
              </p>
              <p className="text-xs text-slate-600">
                Cold-Chain:{" "}
                <strong>
                  {selectedNode.hasColdChain ? "Available" : "Not Available"}
                </strong>
              </p>
              <p className="text-xs text-slate-600">
                Critical Alerts: <strong>{selectedNode.criticalCount}</strong>{" "}
                · High Risk: <strong>{selectedNode.highCount}</strong>
              </p>
            </div>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Select a facility marker on the map.
            </p>
          )}
        </aside>
      </div>

      {/* Accessible table alternative for all route estimates */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-[#0f2544]">
          Proposed Transfer Corridors &amp; Route Estimates
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Proposal</th>
                <th className="py-2 pr-3">Medicine</th>
                <th className="py-2 pr-3 text-right">Qty</th>
                <th className="py-2 pr-3 text-right">Distance</th>
                <th className="py-2 pr-3 text-right">ETA (incl. buffer)</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Route Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {links.map((l) => (
                <tr key={l.proposalId}>
                  <td className="py-2 pr-3 font-mono font-semibold">
                    {l.proposalCode}
                  </td>
                  <td className="py-2 pr-3">
                    {l.medicineSku} — {l.medicineName}
                  </td>
                  <td className="py-2 pr-3 text-right font-bold">{l.quantity}</td>
                  <td className="py-2 pr-3 text-right">
                    {l.distanceKm !== null ? `${l.distanceKm} km` : "N/A"}
                  </td>
                  <td className="py-2 pr-3 text-right">
                    {l.estimatedEtaMinutes} min
                  </td>
                  <td className="py-2 pr-3">
                    <StatusBadge value={l.status} />
                  </td>
                  <td className="py-2 font-mono text-slate-600">
                    {l.routeSource === "google_routes_api"
                      ? "Google Routes API"
                      : "Simulated estimate (Haversine approximation)"}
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
