"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";

interface BatchItem {
  id: number;
  batchNumber: string;
  facilityCode: string;
  facilityName: string;
  onHandQuantity: number;
  reservedQuantity: number;
  usableQuantity: number;
  confirmedIncomingQuantity: number;
  expiryDate: string;
  storageRequirement: string;
}

interface MedicineRow {
  id: number;
  sku: string;
  name: string;
  genericName: string;
  strength: string;
  formulation: string;
  storageRequirement: string;
  unitCost: number;
  currencyCode: string;
  totalOnHand: number;
  totalReserved: number;
  totalUsable: number;
  totalIncoming: number;
  batches: BatchItem[];
}

export default function InventoryPage() {
  const [items, setItems] = useState<MedicineRow[]>([]);
  const [facilities, setFacilities] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [search, setSearch] = useState("");
  const [facilityId, setFacilityId] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: "15",
        });
        if (search.trim()) params.set("search", search.trim());
        if (facilityId) params.set("facilityId", facilityId);

        const res = await fetch(`/api/medicines?${params.toString()}`, {
          cache: "no-store",
          signal,
        });
        if (!res.ok) {
          throw new Error("Failed to load medicine inventory.");
        }
        const body = (await res.json()) as {
          items: MedicineRow[];
          pagination: { totalPages: number };
        };
        if (seq !== requestSeqRef.current) return;
        setItems(body.items);
        setTotalPages(body.pagination.totalPages);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (seq !== requestSeqRef.current) return;
        setError(
          err instanceof Error ? err.message : "Failed to load inventory."
        );
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [page, search, facilityId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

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
      <div>
        <h1 className="text-2xl font-bold text-[#0f2544]">
          Medicine Inventory &amp; Batch Ledger
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Batch-level visibility distinguishing On-Hand, Reserved, Usable
          (On-Hand − Reserved), and Confirmed Incoming stock.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex-1 min-w-[220px]">
          <label
            htmlFor="inv-search"
            className="block text-xs font-semibold text-slate-600"
          >
            Search SKU or Medicine Name
          </label>
          <input
            id="inv-search"
            type="search"
            placeholder="e.g. MED-X, Ceftriaxone, Insulin..."
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="min-w-[220px]">
          <label
            htmlFor="inv-facility"
            className="block text-xs font-semibold text-slate-600"
          >
            Filter by Facility
          </label>
          <select
            id="inv-facility"
            value={facilityId}
            onChange={(e) => {
              setPage(1);
              setFacilityId(e.target.value);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Facilities</option>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.code} — {f.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-600">
            Loading medicine inventory...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            No medicines matched your search criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Medicine</th>
                  <th className="px-4 py-3">Form / Storage</th>
                  <th className="px-4 py-3 text-right">On-Hand</th>
                  <th className="px-4 py-3 text-right">Reserved</th>
                  <th className="px-4 py-3 text-right">Usable</th>
                  <th className="px-4 py-3 text-right">Incoming</th>
                  <th className="px-4 py-3">Batches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((m) => (
                  <React.Fragment key={m.id}>
                    <tr className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#0f2544]">
                        {m.sku}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{m.name}</p>
                        <p className="text-xs text-slate-600">
                          {m.genericName} · {m.strength}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="capitalize">{m.formulation}</span> ·{" "}
                        <StatusBadge
                          value={
                            m.storageRequirement === "ambient"
                              ? "low"
                              : "moderate"
                          }
                          label={m.storageRequirement.replace(/_/g, " ")}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">{m.totalOnHand}</td>
                      <td className="px-4 py-3 text-right text-amber-700">
                        {m.totalReserved}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-teal-700">
                        {m.totalUsable}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600">
                        {m.totalIncoming}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          aria-expanded={expandedId === m.id}
                          aria-label={`${expandedId === m.id ? "Hide" : "View"} ${m.batches.length} batches for ${m.name}`}
                          onClick={() =>
                            setExpandedId(expandedId === m.id ? null : m.id)
                          }
                          className="rounded border border-teal-700 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50"
                        >
                          {expandedId === m.id
                            ? "Hide Batches"
                            : `View (${m.batches.length})`}
                        </button>
                      </td>
                    </tr>
                    {expandedId === m.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={8} className="px-6 py-3">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-left text-slate-600">
                                <th className="py-1.5">Batch ID</th>
                                <th className="py-1.5">Facility</th>
                                <th className="py-1.5 text-right">On-Hand</th>
                                <th className="py-1.5 text-right">Reserved</th>
                                <th className="py-1.5 text-right">Usable</th>
                                <th className="py-1.5 text-right">Incoming</th>
                                <th className="py-1.5">Expiry Date</th>
                              </tr>
                            </thead>
                            <tbody>
                              {m.batches.map((b) => (
                                <tr key={b.id} className="border-b border-slate-100">
                                  <td className="py-1.5 font-mono font-semibold">
                                    {b.batchNumber}
                                  </td>
                                  <td className="py-1.5">
                                    {b.facilityCode} — {b.facilityName}
                                  </td>
                                  <td className="py-1.5 text-right">
                                    {b.onHandQuantity}
                                  </td>
                                  <td className="py-1.5 text-right">
                                    {b.reservedQuantity}
                                  </td>
                                  <td className="py-1.5 text-right font-bold text-teal-700">
                                    {b.usableQuantity}
                                  </td>
                                  <td className="py-1.5 text-right">
                                    {b.confirmedIncomingQuantity}
                                  </td>
                                  <td className="py-1.5 font-mono">
                                    {b.expiryDate}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
