"use client";

import "leaflet/dist/leaflet.css";
import type * as LeafletTypes from "leaflet";
import React, { useEffect, useRef } from "react";

export interface MapNode {
  id: number;
  code: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  hasColdChain: boolean;
  criticalCount: number;
  highCount: number;
  isDonor: boolean;
  nodeStatus: "critical" | "high" | "donor" | "healthy";
}

export interface MapLink {
  proposalId: number;
  proposalCode: string;
  sourceFacilityId: number;
  destinationFacilityId: number;
  medicineSku: string;
  medicineName: string;
  quantity: number;
  status: string;
  estimatedEtaMinutes: number;
  distanceKm: number | null;
  routeSource: string;
}

const NODE_COLORS: Record<MapNode["nodeStatus"], string> = {
  critical: "#dc2626",
  high: "#d97706",
  donor: "#0d9488",
  healthy: "#0f2544",
};

export function SupplyMapCanvas({
  nodes,
  links,
  selectedFacilityId,
  onSelectFacility,
}: {
  nodes: MapNode[];
  links: MapLink[];
  selectedFacilityId: number | null;
  onSelectFacility: (id: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletTypes.Map | null>(null);
  const layerGroupRef = useRef<LeafletTypes.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LeafletTypes | null>(null);
  const hasFitBoundsRef = useRef(false);

  useEffect(() => {
    let active = true;

    async function initMap() {
      if (!containerRef.current || mapRef.current) return;
      const L = await import("leaflet");
      if (!active || !containerRef.current) return;

      leafletRef.current = L;
      const map = L.map(containerRef.current, {
        center: [19.076, 73.5],
        zoom: 6,
        scrollWheelZoom: true,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 18,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;

      renderLayers();
    }

    function renderLayers() {
      const L = leafletRef.current;
      const map = mapRef.current;
      const group = layerGroupRef.current;
      if (!L || !map || !group) return;

      group.clearLayers();
      if (nodes.length === 0) return;

      const nodeById = new Map(nodes.map((n) => [n.id, n]));

      // Draw transfer corridors
      for (const link of links) {
        if (link.status === "rejected") continue;
        const src = nodeById.get(link.sourceFacilityId);
        const dst = nodeById.get(link.destinationFacilityId);
        if (!src || !dst) continue;

        const isApproved =
          link.status === "approved" || link.status === "modified";

        const line = L.polyline(
          [
            [src.latitude, src.longitude],
            [dst.latitude, dst.longitude],
          ],
          {
            color: isApproved ? "#10b981" : "#0d9488",
            weight: isApproved ? 3.5 : 2.5,
            dashArray: isApproved ? undefined : "6, 6",
            opacity: 0.85,
          }
        );

        line.bindTooltip(
          `${src.code} → ${dst.code}: ${link.medicineSku} (${link.quantity}u, ${link.estimatedEtaMinutes}m)`,
          { sticky: true }
        );
        line.addTo(group);
      }

      // Draw facility circle markers
      const boundsPoints: Array<[number, number]> = [];
      for (const node of nodes) {
        boundsPoints.push([node.latitude, node.longitude]);
        const isSelected = selectedFacilityId === node.id;
        const marker = L.circleMarker([node.latitude, node.longitude], {
          radius: isSelected ? 11 : 8,
          fillColor: NODE_COLORS[node.nodeStatus],
          color: isSelected ? "#0f2544" : "#ffffff",
          weight: isSelected ? 3 : 2,
          fillOpacity: 0.95,
        });

        marker.bindTooltip(`${node.code} (${node.nodeStatus.toUpperCase()})`, {
          direction: "top",
          offset: [0, -6],
        });
        marker.bindPopup(
          `<strong>${node.code} — ${node.name}</strong><br/>Region: ${node.region}<br/>Status: ${node.nodeStatus.toUpperCase()}<br/>Critical alerts: ${node.criticalCount}`
        );
        marker.on("click", () => onSelectFacility(node.id));
        marker.addTo(group);
      }

      if (!hasFitBoundsRef.current && boundsPoints.length > 1) {
        map.fitBounds(boundsPoints, { padding: [36, 36] });
        hasFitBoundsRef.current = true;
      }
    }

    if (mapRef.current) {
      renderLayers();
    } else {
      void initMap();
    }

    return () => {
      active = false;
    };
  }, [nodes, links, selectedFacilityId, onSelectFacility]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
        hasFitBoundsRef.current = false;
      }
    };
  }, []);

  if (nodes.length === 0) {
    return (
      <div className="flex h-80 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-sm text-slate-600">
        No facility coordinates available.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        role="img"
        aria-label="Geospatial Supply Network Map showing facility risk nodes and proposed transfer routes"
        className="h-[440px] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-sm z-0"
      />

      {/* Keyboard-accessible facility quick-select bar */}
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label="Facility Map Quick Select"
      >
        {nodes.map((node) => {
          const isSelected = selectedFacilityId === node.id;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => onSelectFacility(node.id)}
              aria-pressed={isSelected}
              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                isSelected
                  ? "border-[#0f2544] bg-[#0f2544] text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {node.code}
            </button>
          );
        })}
      </div>
    </div>
  );
}
