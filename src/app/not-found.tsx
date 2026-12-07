import Link from "next/link";
import React from "react";

export default function NotFoundPage() {
  return (
    <section className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <p className="text-xs font-bold uppercase tracking-wider text-teal-700">
        404 — Route Not Found
      </p>
      <h1 className="mt-2 text-2xl font-bold text-[#0f2544]">
        Requested MEDRELAY View Does Not Exist
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        The supply intelligence page or module path you requested could not be
        found. Use the navigation menu or return to the Command Center.
      </p>
      <div className="mt-6 flex justify-center">
        <Link
          href="/"
          className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Back to Command Center
        </Link>
      </div>
    </section>
  );
}
