import React from "react";

export default function AppLoadingBoundary() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="space-y-6"
    >
      <span className="sr-only">Loading supply intelligence data...</span>
      <div className="h-8 w-72 rounded-lg bg-slate-200 motion-safe:animate-pulse" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((slot) => (
          <div
            key={slot}
            className="h-28 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="h-3 w-24 rounded bg-slate-200 motion-safe:animate-pulse" />
            <div className="mt-4 h-7 w-16 rounded bg-slate-200 motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      <div className="h-64 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="h-4 w-48 rounded bg-slate-200 motion-safe:animate-pulse" />
        <div className="mt-4 h-44 rounded-lg bg-slate-100 motion-safe:animate-pulse" />
      </div>
    </div>
  );
}
