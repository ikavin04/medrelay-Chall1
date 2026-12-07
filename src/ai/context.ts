import { and, eq } from "drizzle-orm";
import { type VerifiedSupplyContext } from "@/ai/service";
import { getDashboardData, getExpiryIntelligenceData } from "@/analytics/queries";
import { type MedrelayDatabase } from "@/database";
import {
  facilities,
  medicines,
  procurementRecommendations,
  stockoutPredictions,
  suppliers,
  transferAllocations,
  transferProposals,
} from "@/database/schema";
import { getDefaultCurrencyCode } from "@/lib/currency";

type FacilityRow = typeof facilities.$inferSelect;
type MedicineRow = typeof medicines.$inferSelect;
type ProposalRow = typeof transferProposals.$inferSelect;

async function resolvePairFocusContext(
  db: MedrelayDatabase,
  targetFacId: number,
  targetMedId: number,
  facMap: Map<number, FacilityRow>,
  medMap: Map<number, MedicineRow>,
  existingProposal: ProposalRow | undefined
): Promise<{
  focusPrediction?: VerifiedSupplyContext["focusPrediction"];
  focusProcurement?: VerifiedSupplyContext["focusProcurement"];
  resolvedProposal?: ProposalRow;
}> {
  const [predRows, procRows, foundProposals] = await Promise.all([
    db
      .select()
      .from(stockoutPredictions)
      .where(
        and(
          eq(stockoutPredictions.facilityId, targetFacId),
          eq(stockoutPredictions.medicineId, targetMedId)
        )
      )
      .limit(1),
    db
      .select()
      .from(procurementRecommendations)
      .where(
        and(
          eq(procurementRecommendations.facilityId, targetFacId),
          eq(procurementRecommendations.medicineId, targetMedId)
        )
      )
      .limit(1),
    existingProposal
      ? Promise.resolve([existingProposal])
      : db
          .select()
          .from(transferProposals)
          .where(
            and(
              eq(transferProposals.destinationFacilityId, targetFacId),
              eq(transferProposals.medicineId, targetMedId)
            )
          )
          .limit(1),
  ]);

  const pred = predRows[0];
  const fac = facMap.get(targetFacId);
  const med = medMap.get(targetMedId);

  const focusPrediction =
    pred && fac && med
      ? {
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
        }
      : undefined;

  let focusProcurement: VerifiedSupplyContext["focusProcurement"];
  const proc = procRows[0];
  if (proc) {
    const [sup] = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, proc.supplierId))
      .limit(1);
    focusProcurement = {
      supplierLeadTimeDays: sup?.leadTimeDays ?? 5,
      recommendedWithoutTransfer: proc.recommendedQuantityWithoutTransfer,
      recommendedAfterTransfer: proc.recommendedQuantityAfterTransfer,
      costWithoutTransfer: Number(proc.estimatedCostWithoutTransfer),
      costAfterTransfer: Number(proc.estimatedCostAfterTransfer),
      urgency: proc.urgency,
    };
  }

  return {
    focusPrediction,
    focusProcurement,
    resolvedProposal: foundProposals[0],
  };
}

async function resolveProposalFocusContext(
  db: MedrelayDatabase,
  proposal: ProposalRow,
  facMap: Map<number, FacilityRow>,
  medMap: Map<number, MedicineRow>
): Promise<NonNullable<VerifiedSupplyContext["focusProposal"]>> {
  const allocs = await db
    .select()
    .from(transferAllocations)
    .where(eq(transferAllocations.transferProposalId, proposal.id));
  const src = facMap.get(proposal.sourceFacilityId);
  const dst = facMap.get(proposal.destinationFacilityId);
  const med = medMap.get(proposal.medicineId);

  return {
    proposalCode: proposal.proposalCode,
    sourceFacilityCode: src?.code ?? "",
    sourceFacilityName: src?.name ?? "",
    destinationFacilityCode: dst?.code ?? "",
    destinationFacilityName: dst?.name ?? "",
    medicineSku: med?.sku ?? "",
    proposedQuantity: proposal.approvedQuantity ?? proposal.proposedQuantity,
    estimatedEtaMinutes: proposal.estimatedEtaMinutes,
    sourceRemainingInventory: proposal.sourceRemainingInventory,
    destinationCoverageAfterDays: Number(
      proposal.destinationCoverageAfterDays
    ),
    expiryRiskReductionUnits: proposal.expiryRiskReductionUnits,
    batches: allocs.map((a) => ({
      batchNumber: a.batchNumber,
      quantity: a.allocatedQuantity,
      expiryDate: a.batchExpiryDate,
    })),
  };
}

/**
 * Queries verified PostgreSQL calculations to build an isolated grounding
 * context for Decision Intelligence without trusting client-supplied metrics.
 */
export async function buildVerifiedSupplyContext(
  db: MedrelayDatabase,
  params: {
    facilityId?: number;
    medicineId?: number;
    proposalId?: number;
  }
): Promise<VerifiedSupplyContext> {
  const [dash, expiryData, allFacs, allMeds] = await Promise.all([
    getDashboardData(),
    getExpiryIntelligenceData(),
    db.select().from(facilities),
    db.select().from(medicines),
  ]);

  const context: VerifiedSupplyContext = {
    currencyCode: getDefaultCurrencyCode(),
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

  const facMap = new Map(allFacs.map((f) => [f.id, f]));
  const medMap = new Map(allMeds.map((m) => [m.id, m]));

  let targetProposal = params.proposalId
    ? (
        await db
          .select()
          .from(transferProposals)
          .where(eq(transferProposals.id, params.proposalId))
          .limit(1)
      )[0]
    : undefined;

  const targetFacId =
    targetProposal?.destinationFacilityId ??
    params.facilityId ??
    allFacs.find((f) => f.code === "FAC-A")?.id;
  const targetMedId =
    targetProposal?.medicineId ??
    params.medicineId ??
    allMeds.find((m) => m.sku === "MED-X")?.id;

  if (targetFacId && targetMedId) {
    const pairFocus = await resolvePairFocusContext(
      db,
      targetFacId,
      targetMedId,
      facMap,
      medMap,
      targetProposal
    );
    context.focusPrediction = pairFocus.focusPrediction;
    context.focusProcurement = pairFocus.focusProcurement;
    targetProposal = pairFocus.resolvedProposal ?? targetProposal;
  }

  if (targetProposal) {
    context.focusProposal = await resolveProposalFocusContext(
      db,
      targetProposal,
      facMap,
      medMap
    );
  }

  return context;
}
