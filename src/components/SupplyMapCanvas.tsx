"use client";

import React from "react";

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

const WIDTH = 820;
const HEIGHT = 460;
const PAD = 54;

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
  if (nodes.length === 0) {
    return (
      <div className="flex h-80 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-sm text-slate-600">
        No facility coordinates available.
      </div>
    );
  }

  const lats = nodes.map((n) => n.latitude);
  const lons = nodes.map((n) => n.longitude);
  const minLat = Math.min(...lats) - 0.5;
  const maxLat = Math.max(...lats) + 0.5;
  const minLon = Math.min(...lons) - 0.5;
  const maxLon = Math.max(...lons) + 0.5;

  const project = (lat: number, lon: number) => {
    const x =
      PAD + ((lon - minLon) / Math.max(0.1, maxLon - minLon)) * (WIDTH - PAD * 2);
    const y =
      HEIGHT -
      PAD -
      ((lat - minLat) / Math.max(0.1, maxLat - minLat)) * (HEIGHT - PAD * 2);
    return { x, y };
  };

  const posById = new Map(
    nodes.map((n) => [n.id, project(n.latitude, n.longitude)])
  );

  const nodeColor: Record<MapNode["nodeStatus"], string> = {
    critical: "#dc2626",
    high: "#d97706",
    donor: "#0d9488",
    healthy: "#1e3a8a",
  };

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-[#0b1b33] p-3">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full min-w-[600px]"
        role="img"
        aria-label="Geospatial Supply Network Map showing facility risk nodes and proposed transfer routes"
      >
        <defs>
          <marker
            id="arrow-teal"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#2dd4bf" />
          </marker>
        </defs>

        {/* Subtle grid */}
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f}>
            <line
              x1={PAD}
              y1={HEIGHT * f}
              x2={WIDTH - PAD}
              y2={HEIGHT * f}
              stroke="#1e3a5f"
              strokeDasharray="4 4"
            />
            <line
              x1={WIDTH * f}
              y1={PAD}
              x2={WIDTH * f}
              y2={HEIGHT - PAD}
              stroke="#1e3a5f"
              strokeDasharray="4 4"
            />
          </g>
        ))}

        {/* Transfer Links */}
        {links
          .filter((l) => l.status !== "rejected")
          .map((link) => {
            const src = posById.get(link.sourceFacilityId);
            const dst = posById.get(link.destinationFacilityId);
            if (!src || !dst) return null;

            const midX = (src.x + dst.x) / 2;
            const midY = (src.y + dst.y) / 2 - 18;
            const isApproved =
              link.status === "approved" || link.status === "modified";

            return (
              <g key={link.proposalId}>
                <path
                  d={`M ${src.x} ${src.y} Q ${midX} ${midY} ${dst.x} ${dst.y}`}
                  fill="none"
                  stroke={isApproved ? "#34d399" : "#2dd4bf"}
                  strokeWidth={isApproved ? 2.8 : 2}
                  strokeDasharray={isApproved ? undefined : "6 4"}
                  markerEnd="url(#arrow-teal)"
                  opacity={0.9}
                />
                <text
                  x={midX}
                  y={midY - 4}
                  textAnchor="middle"
                  fill="#cbd5e1"
                  fontSize={10}
                  fontWeight={600}
                >
                  {link.medicineSku} ({link.quantity}u · {link.estimatedEtaMinutes}m)
                </text>
              </g>
            );
          })}

        {/* Facility Nodes */}
        {nodes.map((node) => {
          const p = posById.get(node.id)!;
          const isSelected = selectedFacilityId === node.id;
          return (
            <g
              key={node.id}
              transform={`translate(${p.x}, ${p.y})`}
              className="cursor-pointer"
              onClick={() => onSelectFacility(node.id)}
              role="button"
              tabIndex={0}
              aria-label={`${node.name} (${node.nodeStatus})`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectFacility(node.id);
                }
              }}
            >
              <circle
                r={isSelected ? 15 : 11}
                fill={nodeColor[node.nodeStatus]}
                stroke={isSelected ? "#ffffff" : "#94a3b8"}
                strokeWidth={isSelected ? 3 : 1.5}
              />
              <text
                y={23}
                textAnchor="middle"
                fill="#f8fafc"
                fontSize={11}
                fontWeight={700}
              >
                {node.code}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
