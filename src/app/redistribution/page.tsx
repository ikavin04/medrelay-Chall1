"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";

interface ProposalItem {
  id: number;
  proposalCode: string;
  sourceFacilityCode: string;
  sourceFacilityName: string;
  destinationFacilityCode: string;
  destinationFacilityName: string;
  medicineSku: string;
  medicineName: string;
  medicineStrength: string;
  medicineFormulation: string;
  storageRequirement: string;
  proposedQuantity: number;
  approvedQuantity: number | null;
  status: "pending" | "approved" | "modified" | "rejected";
  estimatedEtaMinutes: number;
  destinationRiskBefore: string;
  sourceRemainingInventory: number;
  destinationCoverageAfterDays: number;
  expiryRiskReductionUnits: number;
  rejectionOrDecisionReason: string | null;
  explanation: string;
  allocations: Array<{
    id: number;
    batchNumber: string;
    allocatedQuantity: number;
    batchExpiryDate: string;
  }>;
}

interface RejectedCandidate {
  sourceFacilityCode: string;
  destinationFacilityCode: string;
  medicineSku: string;
  reasonCode: string;
  reasonMessage: string;
}

export default function RedistributionPage() {
  const [proposals, setProposals] = useState<ProposalItem[]>([]);
  const [rejected, setRejected] = useState<RejectedCandidate[]>([]);
  const [algorithmNote, setAlgorithmNote] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [userRole, setUserRole] = useState<"ADMIN" | "ANALYST" | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [decisionTarget, setDecisionTarget] = useState<ProposalItem | null>(
    null
  );
  const [decisionAction, setDecisionAction] = useState<
    "approve" | "modify" | "reject"
  >("approve");
  const [modifiedQty, setModifiedQty] = useState("");
  const [reason, setReason] = useState(
    "Approved simulated FEFO transfer after verifying donor safety reserve and ETA."
  );
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      const [redRes, authRes] = await Promise.all([
        fetch(`/api/redistribution?${params.toString()}`, {
          cache: "no-store",
        }),
        fetch("/api/auth", { cache: "no-store" }),
      ]);
      if (redRes.ok) {
        const body = (await redRes.json()) as {
          proposals: ProposalItem[];
          rejectedCandidates: RejectedCandidate[];
          algorithmNote: string;
        };
        setProposals(body.proposals);
        setRejected(body.rejectedCandidates);
        setAlgorithmNote(body.algorithmNote);
      }
      if (authRes.ok) {
        const auth = (await authRes.json()) as {
          user: { role: "ADMIN" | "ANALYST" } | null;
        };
        setUserRole(auth.user?.role ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadData();
    const onAuthChange = () => void loadData();
    window.addEventListener("medrelay:auth-changed", onAuthChange);
    return () =>
      window.removeEventListener("medrelay:auth-changed", onAuthChange);
  }, [loadData]);

  async function submitDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!decisionTarget) return;
    setSubmitting(true);
    setActionMessage(null);

    try {
      const res = await fetch("/api/redistribution", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposalId: decisionTarget.id,
          action: decisionAction,
          modifiedQuantity:
            decisionAction === "modify" ? Number(modifiedQty) : undefined,
          reason,
          idempotencyKey: `ui-${decisionTarget.id}-${decisionAction}-${Date.now()}`,
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionMessage({
          type: "error",
          text: body.error ?? "Failed to submit transfer decision.",
        });
        return;
      }
      setActionMessage({
        type: "success",
        text: `Proposal ${decisionTarget.proposalCode} ${decisionAction}d. Inventory, forecasts, procurement, and audit log updated atomically.`,
      });
      setDecisionTarget(null);
      await loadData();
    } catch {
      setActionMessage({
        type: "error",
        text: "Network error submitting transfer decision.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0f2544]">
            Redistribution Planner
          </h1>
          <p className="mt-1 text-sm text-slate-600">{algorithmNote}</p>
        </div>

        <div>
          <label
            htmlFor="red-status"
            className="mr-2 text-xs font-semibold text-slate-600"
          >
            Status:
          </label>
          <select
            id="red-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Proposals</option>
            <option value="pending">Pending Review</option>
            <option value="approved">Approved</option>
            <option value="modified">Modified</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {actionMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-lg border p-3 text-sm font-medium ${
            actionMessage.type === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-red-300 bg-red-50 text-red-900"
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {userRole !== "ADMIN" && (
        <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">
          Viewing in read-only mode ({userRole ?? "Guest"}). Sign in as{" "}
          <strong>ADMIN</strong> via the top bar to approve, modify, or reject
          simulated transfer proposals.
        </div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl bg-white" />
      ) : proposals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No transfer proposals match the selected filter.
        </div>
      ) : (
        <div className="space-y-4">
          {proposals.map((p) => (
            <article
              key={p.id}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-teal-700">
                      {p.proposalCode}
                    </span>
                    <StatusBadge value={p.status} />
                    <StatusBadge
                      value={p.destinationRiskBefore}
                      label={`Dest Risk: ${p.destinationRiskBefore}`}
                    />
                  </div>
                  <h2 className="mt-1 text-base font-bold text-[#0f2544]">
                    {p.sourceFacilityCode} ({p.sourceFacilityName}) →{" "}
                    {p.destinationFacilityCode} ({p.destinationFacilityName})
                  </h2>
                  <p className="text-sm text-slate-700">
                    {p.medicineSku} — {p.medicineName} ({p.medicineStrength}{" "}
                    {p.medicineFormulation}) ·{" "}
                    <strong>
                      {p.approvedQuantity ?? p.proposedQuantity} units
                    </strong>
                    {p.approvedQuantity !== null &&
                      p.approvedQuantity !== p.proposedQuantity && (
                        <span className="ml-1 text-xs text-slate-500">
                          (Original proposed: {p.proposedQuantity})
                        </span>
                      )}
                  </p>
                </div>

                {p.status === "pending" && userRole === "ADMIN" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionTarget(p);
                        setDecisionAction("approve");
                        setModifiedQty(String(p.proposedQuantity));
                        setReason(
                          `Approved simulated FEFO transfer ${p.proposalCode} to avert destination stockout.`
                        );
                      }}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                    >
                      Approve Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionTarget(p);
                        setDecisionAction("modify");
                        setModifiedQty(String(p.proposedQuantity));
                        setReason(
                          `Modified transfer quantity for ${p.proposalCode} after logistics check.`
                        );
                      }}
                      className="rounded-lg border border-[#0f2544] px-3 py-1.5 text-xs font-semibold text-[#0f2544] hover:bg-slate-100"
                    >
                      Modify Qty
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionTarget(p);
                        setDecisionAction("reject");
                        setReason(
                          `Rejected ${p.proposalCode}; retaining inventory at donor depot.`
                        );
                      }}
                      className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-5">
                <div>
                  <dt className="text-slate-500">
                    Est. Arrival (simulated incl. 120m buffer)
                  </dt>
                  <dd className="font-bold">
                    {p.estimatedEtaMinutes} min (
                    {(p.estimatedEtaMinutes / 60).toFixed(1)}h)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Donor Remaining</dt>
                  <dd className="font-bold">{p.sourceRemainingInventory} units</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Dest Coverage After</dt>
                  <dd className="font-bold text-teal-700">
                    {p.destinationCoverageAfterDays.toFixed(1)} days
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Expiry Risk Mitigated</dt>
                  <dd className="font-bold">{p.expiryRiskReductionUnits} units</dd>
                </div>
                <div>
                  <dt className="text-slate-500">FEFO Batch Allocations</dt>
                  <dd className="font-mono font-semibold">
                    {p.allocations
                      .map((a) => `${a.batchNumber}(${a.allocatedQuantity})`)
                      .join(", ")}
                  </dd>
                </div>
              </dl>

              <p className="mt-3 text-xs text-slate-600">{p.explanation}</p>
              {p.rejectionOrDecisionReason && (
                <p className="mt-1 text-xs font-medium text-[#0f2544]">
                  Decision note: {p.rejectionOrDecisionReason}
                </p>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Decision Modal */}
      {decisionTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="decision-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2
              id="decision-modal-title"
              className="text-lg font-bold text-[#0f2544]"
            >
              Confirm {decisionAction.toUpperCase()} —{" "}
              {decisionTarget.proposalCode}
            </h2>
            <form onSubmit={submitDecision} className="mt-4 space-y-4">
              {decisionAction === "modify" && (
                <div>
                  <label
                    htmlFor="mod-qty"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Approved Transfer Quantity (original:{" "}
                    {decisionTarget.proposedQuantity})
                  </label>
                  <input
                    id="mod-qty"
                    type="number"
                    min={1}
                    required
                    value={modifiedQty}
                    onChange={(e) => setModifiedQty(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="decision-reason"
                  className="block text-sm font-medium text-slate-700"
                >
                  Audit Reason (Required)
                </label>
                <textarea
                  id="decision-reason"
                  rows={3}
                  minLength={5}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDecisionTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {submitting ? "Processing..." : "Confirm Decision"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rejected Candidates Explainability Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-[#0f2544]">
          Rejected Donor Candidates (Constraint Transparency)
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Specific reasons non-viable facilities or batches were excluded by the
          deterministic redistribution engine.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Medicine</th>
                <th className="py-2 pr-3">Source → Dest</th>
                <th className="py-2 pr-3">Reason Code</th>
                <th className="py-2">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rejected.slice(0, 20).map((r, idx) => (
                <tr key={idx}>
                  <td className="py-2 pr-3 font-mono font-semibold">
                    {r.medicineSku}
                  </td>
                  <td className="py-2 pr-3">
                    {r.sourceFacilityCode} → {r.destinationFacilityCode}
                  </td>
                  <td className="py-2 pr-3 font-mono text-red-700">
                    {r.reasonCode}
                  </td>
                  <td className="py-2 text-slate-700">{r.reasonMessage}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
