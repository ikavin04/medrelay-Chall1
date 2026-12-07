"use client";

import Link from "next/link";
import React from "react";

export default function AppErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <section
      role="alert"
      className="mx-auto max-w-xl rounded-xl border border-red-200 bg-white p-8 text-center shadow-sm"
    >
      <p className="text-xs font-bold uppercase tracking-wider text-red-700">
        Temporary Service Interruption
      </p>
      <h1 className="mt-2 text-xl font-bold text-[#0f2544]">
        Unable to Load Supply Intelligence View
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        MEDRELAY encountered an unexpected error while rendering this module.
        Your stored inventory and audit records remain safe and unchanged.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Try Again
        </button>
        <Link
          href="/"
          className="rounded-lg border border-[#0f2544] px-4 py-2 text-sm font-semibold text-[#0f2544] hover:bg-slate-100"
        >
          Return to Command Center
        </Link>
      </div>
    </section>
  );
}
