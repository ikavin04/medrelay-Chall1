import React from "react";

const VARIANT_STYLES: Record<string, string> = {
  critical: "bg-red-100 text-red-900 border-red-300",
  immediate: "bg-red-100 text-red-900 border-red-300",
  "7d": "bg-red-100 text-red-900 border-red-300",
  high: "bg-amber-100 text-amber-900 border-amber-300",
  urgent: "bg-amber-100 text-amber-900 border-amber-300",
  "30d": "bg-amber-100 text-amber-900 border-amber-300",
  moderate: "bg-sky-100 text-sky-900 border-sky-300",
  planned: "bg-sky-100 text-sky-900 border-sky-300",
  pending: "bg-amber-100 text-amber-900 border-amber-300",
  approved: "bg-emerald-100 text-emerald-900 border-emerald-300",
  modified: "bg-teal-100 text-teal-900 border-teal-300",
  rejected: "bg-slate-200 text-slate-800 border-slate-300",
  low: "bg-emerald-100 text-emerald-900 border-emerald-300",
  safe: "bg-emerald-100 text-emerald-900 border-emerald-300",
  none: "bg-slate-100 text-slate-700 border-slate-300",
  donor: "bg-teal-100 text-teal-900 border-teal-300",
  healthy: "bg-emerald-100 text-emerald-900 border-emerald-300",
  draft_generated: "bg-teal-100 text-teal-900 border-teal-300",
  recommended: "bg-slate-100 text-slate-800 border-slate-300",
};

export function StatusBadge({
  value,
  label,
}: {
  value: string;
  label?: string;
}) {
  const style =
    VARIANT_STYLES[value.toLowerCase()] ??
    "bg-slate-100 text-slate-800 border-slate-300";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${style}`}
    >
      {label ?? value.replace(/_/g, " ")}
    </span>
  );
}
