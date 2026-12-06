"use client";

import React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export function RiskBreakdownChart({
  data,
}: {
  data: Array<{ level: string; count: number }>;
}) {
  const colors: Record<string, string> = {
    critical: "#dc2626",
    high: "#d97706",
    moderate: "#0284c7",
    low: "#0d9488",
  };

  return (
    <div className="h-64 w-full" role="img" aria-label="Stockout risk distribution chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="level" tick={{ fontSize: 12, fill: "#334155" }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#334155" }} />
          <Tooltip />
          <Bar dataKey="count" radius={[6, 6, 0, 0]}>
            {data.map((entry) => (
              <Cell
                key={entry.level}
                fill={colors[entry.level] ?? "#0f2544"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function InventoryProjectionChart({
  data,
  reorderPoint,
  title,
}: {
  data: Array<{
    day: number;
    date: string;
    projectedInventory: number;
    reorderPoint: number;
    safetyStockUnits: number;
  }>;
  reorderPoint: number;
  title: string;
}) {
  return (
    <div className="h-64 w-full" role="img" aria-label={title}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis
            dataKey="day"
            tickFormatter={(d) => `D+${d}`}
            tick={{ fontSize: 11, fill: "#475569" }}
          />
          <YAxis tick={{ fontSize: 11, fill: "#475569" }} />
          <Tooltip
            labelFormatter={(d) => `Day +${d}`}
            formatter={(val) => [`${val ?? 0} units`, "Projected Stock"]}
          />
          <ReferenceLine
            y={reorderPoint}
            stroke="#d97706"
            strokeDasharray="4 4"
            label={{ value: "Reorder Pt", fontSize: 10, fill: "#b45309" }}
          />
          <Area
            type="monotone"
            dataKey="projectedInventory"
            stroke="#0d9488"
            fill="#99f6e4"
            strokeWidth={2}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ConsumptionHistoryChart({
  data,
}: {
  data: Array<{ date: string; quantity: number }>;
}) {
  return (
    <div className="h-56 w-full" role="img" aria-label="30-day historical consumption chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis
            dataKey="date"
            tickFormatter={(d: string) => d.slice(5)}
            tick={{ fontSize: 10, fill: "#475569" }}
          />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#475569" }} />
          <Tooltip />
          <Bar dataKey="quantity" fill="#0f2544" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
