import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { aiQueryRequestSchema } from "@/ai/schemas";
import {
  generateAiDecisionExplanation,
  type VerifiedSupplyContext,
} from "@/ai/service";
import { getDashboardData, getExpiryIntelligenceData } from "@/analytics/queries";
import { getDb } from "@/database";
import {
  facilities,
  medicines,
  procurementRecommendations,
  stockoutPredictions,
  suppliers,
  transferAllocations,
  transferProposals,
} from "@/database/schema";
import {
  apiJson,
  apiOptions,
  enforceRateLimit,
  getClientKey,
  getRequestSessionUser,
  parseBoundedJson,
  verifySameOriginRequest,
} from "@/lib/api-helpers";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { logError } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const MAX_AI_BODY_BYTES = 4096;

export async function OPTIONS(request: NextRequest) {
  return apiOptions(request);
}

export async function POST(request: NextRequest) {
  const csrfErr = verifySameOriginRequest(request);
  if (csrfErr) return csrfErr;

  const sessionUser = await getRequestSessionUser();
  let rateErr: ReturnType<typeof enforceRateLimit> = null;
  if (sessionUser) {
    const authDecision = checkRateLimit(`ai_auth:${sessionUser.userId}`, 15, 60_000);
    if (!authDecision.allowed) {
      rateErr = apiJson(
        request,
        {
          error: "Rate limit exceeded. Please wait before retrying.",
          retryAfterSeconds: authDecision.retryAfterSeconds,
        },
        429
      );
    }
  } else {
    rateErr = enforceRateLimit(request, "ai_anon_ip", 6, 60_000);
  }
  if (rateErr) return rateErr;

  const bounded = await parseBoundedJson(request, MAX_AI_BODY_BYTES);
  if (!bounded.ok) return bounded.response;

  const parsed = aiQueryRequestSchema.safeParse(bounded.data);
  if (!parsed.success) {
    return apiJson(
      request,
      {
        error: "Invalid AI query request.",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const db = getDb();
    const dash = await getDashboardData();
    const expiryData = await getExpiryIntelligenceData();
    const currencyCode = getDefaultCurrencyCode();

    const context: VerifiedSupplyContext = {
      currencyCode,
      totals: {
        facilities: dash.kpis.totalFacilities,
        medicines: dash.kpis.totalMedicinesMonitored,
        criticalAlerts: dash.kpis.criticalStockoutAlerts,
        highRiskItems: dash.kpis.highRiskMedicineCount,
        expiringSoonBatches: dash.kpis.approachingExpiryBatches,
        pendingProposals: dash.kpis.availableRedistributionOpportunities,
        totalProcurementEstimate: dash.kpis.estimatedProcurementWithoutTransfer,
      },
      focusExpirySummary: {
        batchesExpiring7d: expiryData.summary.expiring7dCount,
        batchesExpiring30d: expiryData.summary.expiring30dCount,
        totalUnconsumedUnits: expiryData.summary.totalExpectedUnconsumedUnits,
        totalWastageValue: expiryData.summary.totalPotentialWastageValue,
      },
    };

    // Determine focus facility & medicine (defaults to Challenge Scenario Facility A + Medicine X)
    const allFacs = await db.select().from(facilities);
    const allMeds = await db.select().from(medicines);
    const facMap = new Map(allFacs.map((f) => [f.id, f]));
    const medMap = new Map(allMeds.map((m) => [m.id, m]));

    let targetProposal = parsed.data.proposalId
      ? (
          await db
            .select()
            .from(transferProposals)
            .where(eq(transferProposals.id, parsed.data.proposalId))
            .limit(1)
        )[0]
      : undefined;

    let targetFacId = parsed.data.facilityId;
    let targetMedId = parsed.data.medicineId;

    if (targetProposal) {
      targetFacId = targetProposal.destinationFacilityId;
      targetMedId = targetProposal.medicineId;
    } else if (!targetFacId || !targetMedId) {
      const facA = allFacs.find((f) => f.code === "FAC-A");
      const medX = allMeds.find((m) => m.sku === "MED-X");
      targetFacId = targetFacId ?? facA?.id;
      targetMedId = targetMedId ?? medX?.id;
    }

    if (targetFacId && targetMedId) {
      const [pred] = await db
        .select()
        .from(stockoutPredictions)
        .where(
          and(
            eq(stockoutPredictions.facilityId, targetFacId),
            eq(stockoutPredictions.medicineId, targetMedId)
          )
        )
        .limit(1);

      const fac = facMap.get(targetFacId);
      const med = medMap.get(targetMedId);

      if (pred && fac && med) {
        context.focusPrediction = {
          facilityCode: fac.code,
          facilityName: fac.name,
          medicineSku: med.sku,
          medicineName: med.name,
          usableInventory: pred.usableInventory,
          forecastDailyDemand: Number(pred.forecastDailyDemand),
          avg7dDemand: Number(pred.avg7dDemand),
          avg28dDemand: Number(pred.avg28dDemand),
          daysOfCoverage: pred.daysOfCoverage
            ? Number(pred.daysOfCoverage)
            : null,
          projectedStockoutDate: pred.projectedStockoutDate,
          reorderPoint: pred.reorderPoint,
          riskLevel: pred.riskLevel,
          dataConfidence: pred.dataConfidence,
        };
      }

      if (!targetProposal) {
        const [foundProp] = await db
          .select()
          .from(transferProposals)
          .where(
            and(
              eq(transferProposals.destinationFacilityId, targetFacId),
              eq(transferProposals.medicineId, targetMedId)
            )
          )
          .limit(1);
        targetProposal = foundProp;
      }

      const [proc] = await db
        .select()
        .from(procurementRecommendations)
        .where(
          and(
            eq(procurementRecommendations.facilityId, targetFacId),
            eq(procurementRecommendations.medicineId, targetMedId)
          )
        )
        .limit(1);

      if (proc) {
        const [sup] = await db
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, proc.supplierId))
          .limit(1);
        context.focusProcurement = {
          supplierLeadTimeDays: sup?.leadTimeDays ?? 5,
          recommendedWithoutTransfer: proc.recommendedQuantityWithoutTransfer,
          recommendedAfterTransfer: proc.recommendedQuantityAfterTransfer,
          costWithoutTransfer: Number(proc.estimatedCostWithoutTransfer),
          costAfterTransfer: Number(proc.estimatedCostAfterTransfer),
          urgency: proc.urgency,
        };
      }
    }

    if (targetProposal) {
      const allocs = await db
        .select()
        .from(transferAllocations)
        .where(eq(transferAllocations.transferProposalId, targetProposal.id));
      const src = facMap.get(targetProposal.sourceFacilityId);
      const dst = facMap.get(targetProposal.destinationFacilityId);
      const med = medMap.get(targetProposal.medicineId);

      context.focusProposal = {
        proposalCode: targetProposal.proposalCode,
        sourceFacilityCode: src?.code ?? "",
        sourceFacilityName: src?.name ?? "",
        destinationFacilityCode: dst?.code ?? "",
        destinationFacilityName: dst?.name ?? "",
        medicineSku: med?.sku ?? "",
        proposedQuantity:
          targetProposal.approvedQuantity ?? targetProposal.proposedQuantity,
        estimatedEtaMinutes: targetProposal.estimatedEtaMinutes,
        sourceRemainingInventory: targetProposal.sourceRemainingInventory,
        destinationCoverageAfterDays: Number(
          targetProposal.destinationCoverageAfterDays
        ),
        expiryRiskReductionUnits: targetProposal.expiryRiskReductionUnits,
        batches: allocs.map((a) => ({
          batchNumber: a.batchNumber,
          quantity: a.allocatedQuantity,
          expiryDate: a.batchExpiryDate,
        })),
      };
    }

    const isPresetUnauthenticated =
      sessionUser === null &&
      !parsed.data.question &&
      !parsed.data.facilityId &&
      !parsed.data.medicineId &&
      !parsed.data.proposalId;

    const allowLiveGemini = sessionUser !== null || isPresetUnauthenticated;
    const clientIpKey = getClientKey(request);

    const explanation = await generateAiDecisionExplanation({
      taskType: parsed.data.taskType,
      context,
      question: parsed.data.question,
      allowLiveGemini,
      canConsumeLiveBudget:
        sessionUser !== null
          ? undefined
          : () =>
              checkRateLimit(`ai_anon_gemini:${clientIpKey}`, 8, 300_000).allowed &&
              checkRateLimit("ai_anon_gemini_global", 20, 300_000).allowed,
      deterministicReason:
        !allowLiveGemini
          ? "Guest custom Q&A and parameter overrides run in verified deterministic mode to prevent unauthenticated Gemini quota abuse."
          : undefined,
    });

    return apiJson(request, explanation);
  } catch (error) {
    logError("api_ai_error", error);
    return apiJson(
      request,
      { error: "Failed to generate AI decision explanation." },
      500
    );
  }
}
