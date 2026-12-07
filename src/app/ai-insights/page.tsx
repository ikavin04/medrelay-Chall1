"use client";

import React, { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";

interface AiResponsePayload {
  taskType: string;
  source: "gemini_api" | "deterministic_fallback";
  model: string;
  cached: boolean;
  disclaimer: string;
  summary: string;
  mainShortageReason: string;
  impact: string;
  recommendedAction: string;
  alternativeAction: string;
  supportingFacts: string[];
  limitations: string[];
  generatedAt: string;
}

export default function AiInsightsPage() {
  const [taskType, setTaskType] = useState("transfer_vs_procurement");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AiResponsePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const executeAiQuery = useCallback(
    async (selectedTask: string, q: string, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/ai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            taskType: selectedTask,
            ...(q.trim().length >= 3 ? { question: q.trim() } : {}),
          }),
        });
        const body = (await res.json()) as AiResponsePayload & {
          error?: string;
        };
        if (!res.ok) {
          setError(body.error ?? "AI query failed.");
          return;
        }
        setResult(body);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Network error contacting AI Decision Intelligence.");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    void executeAiQuery("transfer_vs_procurement", "", controller.signal);
    return () => controller.abort();
  }, [executeAiQuery]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#0f2544]">
          AI Decision Intelligence
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Grounded structured-JSON decision briefings powered by Gemini API (with
          deterministic local fallback). AI never alters calculated quantities or
          inventory records.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void executeAiQuery(taskType, question);
        }}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label
              htmlFor="ai-task"
              className="block text-xs font-semibold text-slate-600"
            >
              Analysis Brief Type
            </label>
            <select
              id="ai-task"
              value={taskType}
              onChange={(e) => setTaskType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="transfer_vs_procurement">
                Transfer vs Procurement Comparison (Fac A Med X)
              </option>
              <option value="stockout_explanation">
                Stockout Risk Explanation
              </option>
              <option value="donor_selection">Donor Selection Rationale</option>
              <option value="expiry_summary">Expiry Wastage Summary</option>
              <option value="executive_report">Executive Supply Report</option>
              <option value="inventory_qa">Grounded Inventory Q&amp;A</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ai-question"
              className="block text-xs font-semibold text-slate-600"
            >
              Optional Supply Question (Prompt-Injection Guarded)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="ai-question"
                type="text"
                maxLength={500}
                placeholder="e.g. Why is transferring Medicine X from Facility B safer than ordering from supplier?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {loading ? "Generating..." : "Analyze"}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">
              Preset domain briefings use verified database metrics. Guest
              custom questions evaluate locally in deterministic mode to prevent
              unauthenticated LLM quota abuse.
            </p>
          </div>
        </div>
      </form>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {result && (
        <article className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <StatusBadge
                value={
                  result.source === "gemini_api" ? "approved" : "moderate"
                }
                label={
                  result.source === "gemini_api"
                    ? `Gemini API (${result.model})`
                    : "Deterministic Fallback Mode"
                }
              />
              {result.cached && (
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  Cached
                </span>
              )}
            </div>
            <span className="font-mono text-xs text-slate-600">
              {new Date(result.generatedAt).toLocaleString()}
            </span>
          </div>

          <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
            {result.disclaimer}
          </p>

          <div>
            <h2 className="text-sm font-bold uppercase text-slate-600">
              Executive Summary
            </h2>
            <p className="mt-1 text-base font-medium text-[#0f2544]">
              {result.summary}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-4">
              <h3 className="text-xs font-bold uppercase text-slate-600">
                Main Reason
              </h3>
              <p className="mt-1 text-sm text-slate-800">
                {result.mainShortageReason}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4">
              <h3 className="text-xs font-bold uppercase text-slate-600">
                Projected Impact
              </h3>
              <p className="mt-1 text-sm text-slate-800">{result.impact}</p>
            </div>
            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-4">
              <h3 className="text-xs font-bold uppercase text-teal-800">
                Recommended Action
              </h3>
              <p className="mt-1 text-sm text-slate-900">
                {result.recommendedAction}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4">
              <h3 className="text-xs font-bold uppercase text-slate-600">
                Alternative Action
              </h3>
              <p className="mt-1 text-sm text-slate-800">
                {result.alternativeAction}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <h3 className="text-xs font-bold uppercase text-slate-600">
                Verified Supporting Facts
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700">
                {result.supportingFacts.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase text-slate-600">
                Scope &amp; Limitations
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-600">
                {result.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          </div>
        </article>
      )}
    </div>
  );
}
