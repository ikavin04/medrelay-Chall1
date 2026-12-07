import { and, eq } from "drizzle-orm";
import { type MedrelayDatabase } from "@/database";
import {
  consumptionRecords,
  expiryPredictions,
  facilities,
  inventoryBatches,
  medicines,
  procurementRecommendations,
  routeEstimates,
  stockoutPredictions,
  suppliers,
  transferAllocations,
  transferProposals,
} from "@/database/schema";
import { computeStockoutForecast } from "@/forecasting/engine";
import { type DailyConsumptionPoint } from "@/forecasting/types";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { computeUsableQuantity } from "@/lib/inventory";
import { computeProcurementRecommendation } from "@/procurement/calculator";
import { simulateFefoExpiry } from "@/redistribution/fefo-expiry";
import { generateRedistributionProposals } from "@/redistribution/matcher";
import {
  type BatchRecordInput,
  type FacilityMedicineForecastContext,
  type FefoExpiryPrediction,
  type RejectedCandidateReason,
} from "@/redistribution/types";

export type DbOrTx =
  | MedrelayDatabase
  | Parameters<Parameters<MedrelayDatabase["transaction"]>[0]>[0];

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface PipelineRunSummary {
  referenceDate: string;
  stockoutCount: number;
  expiryCount: number;
  newProposalsCount: number;
  procurementCount: number;
  rejectedCandidates: RejectedCandidateReason[];
}

/**
 * Recomputes stockout_predictions, expiry_predictions, redistribution proposals (non-destructive
 * unless resetProposals=true), and procurement_recommendations inside the supplied DB/transaction.
 */
export async function recomputeSupplyIntelligence(
  db: DbOrTx,
  options?: {
    referenceDate?: string;
    resetProposals?: boolean;
  }
): Promise<PipelineRunSummary> {
  const referenceDate = options?.referenceDate ?? getTodayIsoDate();
  const resetProposals = options?.resetProposals ?? false;
  const currencyCode = getDefaultCurrencyCode();

  const allFacilities = await db.select().from(facilities);
  const allMedicines = await db.select().from(medicines);
  const allSuppliers = await db.select().from(suppliers);
  const allBatches = await db.select().from(inventoryBatches);
  const allConsumption = await db.select().from(consumptionRecords);
  const allRoutes = await db.select().from(routeEstimates);

  const supplierByMedicineId = new Map(
    allSuppliers.map((s) => [s.medicineId, s])
  );
  const medicineById = new Map(allMedicines.map((m) => [m.id, m]));

  // Group consumption records by `${facilityId}:${medicineId}`
  const consumptionMap = new Map<string, DailyConsumptionPoint[]>();
  for (const row of allConsumption) {
    const key = `${row.facilityId}:${row.medicineId}`;
    const list = consumptionMap.get(key) ?? [];
    list.push({ date: row.consumptionDate, quantity: row.quantityConsumed });
    consumptionMap.set(key, list);
  }

  // Group batches by `${facilityId}:${medicineId}`
  const batchesByPair = new Map<string, BatchRecordInput[]>();
  const activePairs = new Set<string>();
  for (const b of allBatches) {
    const key = `${b.facilityId}:${b.medicineId}`;
    activePairs.add(key);
    const arr = batchesByPair.get(key) ?? [];
    arr.push({
      batchId: b.id,
      batchNumber: b.batchNumber,
      facilityId: b.facilityId,
      medicineId: b.medicineId,
      strength: b.strength,
      formulation: b.formulation,
      storageRequirement: b.storageRequirement,
      onHandQuantity: b.onHandQuantity,
      reservedQuantity: b.reservedQuantity,
      confirmedIncomingQuantity: b.confirmedIncomingQuantity,
      expiryDate: b.expiryDate,
    });
    batchesByPair.set(key, arr);
  }
  for (const key of consumptionMap.keys()) {
    activePairs.add(key);
  }

  // 1. Compute stockout predictions + FEFO expiry predictions
  const stockoutRows: Array<typeof stockoutPredictions.$inferInsert> = [];
  const forecastContexts: FacilityMedicineForecastContext[] = [];
  const expiryRows: Array<typeof expiryPredictions.$inferInsert> = [];
  const fefoPredictions: FefoExpiryPrediction[] = [];

  for (const pairKey of activePairs) {
    const [facIdStr, medIdStr] = pairKey.split(":");
    const facilityId = Number(facIdStr);
    const medicineId = Number(medIdStr);
    const med = medicineById.get(medicineId);
    const sup = supplierByMedicineId.get(medicineId);
    if (!med || !sup) continue;

    const pairBatches = batchesByPair.get(pairKey) ?? [];
    let usableInventory = 0;
    let confirmedIncomingUnits = 0;
    for (const b of pairBatches) {
      usableInventory += computeUsableQuantity(
        b.onHandQuantity,
        b.reservedQuantity
      );
      confirmedIncomingUnits += b.confirmedIncomingQuantity;
    }

    const dailyConsumptions = consumptionMap.get(pairKey) ?? [];
    const fc = computeStockoutForecast({
      dailyConsumptions,
      usableInventory,
      leadTimeDays: sup.leadTimeDays,
      safetyDays: med.defaultSafetyDays,
      referenceDate,
    });

    stockoutRows.push({
      facilityId,
      medicineId,
      avg7dDemand: fc.avg7dDemand.toFixed(4),
      avg28dDemand: fc.avg28dDemand.toFixed(4),
      forecastDailyDemand: fc.forecastDailyDemand.toFixed(4),
      demandStdDev: fc.demandStdDev.toFixed(4),
      demandVariabilityCv: fc.demandVariabilityCv.toFixed(4),
      dataCompleteness: fc.dataCompleteness.toFixed(4),
      observationCount: fc.observationCount,
      usableInventory: fc.usableInventory,
      daysOfCoverage:
        fc.daysOfCoverage !== null ? fc.daysOfCoverage.toFixed(2) : null,
      projectedStockoutDate: fc.projectedStockoutDate,
      reorderPoint: fc.reorderPoint,
      safetyStockUnits: fc.safetyStockUnits,
      riskLevel: fc.riskLevel,
      dataConfidence: fc.dataConfidence,
      explanationFactors: fc.explanationFactors,
    });

    forecastContexts.push({
      facilityId,
      medicineId,
      forecastDailyDemand: fc.forecastDailyDemand,
      usableInventory: fc.usableInventory,
      confirmedIncomingUnits,
      daysOfCoverage: fc.daysOfCoverage,
      reorderPoint: fc.reorderPoint,
      safetyStockUnits: fc.safetyStockUnits,
      riskLevel: fc.riskLevel,
      leadTimeDays: sup.leadTimeDays,
    });

    if (pairBatches.length > 0) {
      const fefo = simulateFefoExpiry({
        batches: pairBatches,
        forecastDailyDemand: fc.forecastDailyDemand,
        unitCost: Number(med.unitCost),
        currencyCode: med.currencyCode || currencyCode,
        referenceDate,
        donorSafetyReserveUnits: fc.safetyStockUnits,
      });
      for (const ep of fefo) {
        fefoPredictions.push(ep);
        expiryRows.push({
          batchId: ep.batchId,
          facilityId: ep.facilityId,
          medicineId: ep.medicineId,
          daysToExpiry: ep.daysToExpiry,
          expectedConsumptionBeforeExpiry: ep.expectedConsumptionBeforeExpiry,
          expectedUnconsumedUnits: ep.expectedUnconsumedUnits,
          potentialWastageValue: ep.potentialWastageValue.toFixed(2),
          currencyCode: ep.currencyCode,
          redistributionEligibleUnits: ep.redistributionEligibleUnits,
          riskWindow: ep.riskWindow,
        });
      }
    }
  }

  await db.delete(stockoutPredictions);
  if (stockoutRows.length > 0) {
    await db.insert(stockoutPredictions).values(stockoutRows);
  }

  await db.delete(expiryPredictions);
  if (expiryRows.length > 0) {
    await db.insert(expiryPredictions).values(expiryRows);
  }

  // 2. Redistribution matching (preserving active/decided proposals unless resetProposals=true)
  if (resetProposals) {
    await db.delete(transferAllocations);
    await db.delete(transferProposals);
  }

  const existingProposals = resetProposals
    ? []
    : await db.select().from(transferProposals);
  const existingAllocations = resetProposals
    ? []
    : await db.select().from(transferAllocations);

  const proposalById = new Map(existingProposals.map((p) => [p.id, p]));
  const existingPendingBatchAllocations = new Map<number, number>();
  const existingPendingDestinationUnits = new Map<string, number>();
  const existingPendingDestinationPairs = new Set<string>();
  const approvedDestinationUnits = new Map<string, number>();

  for (const p of existingProposals) {
    const pairKey = `${p.destinationFacilityId}:${p.medicineId}`;
    if (p.status === "pending") {
      existingPendingDestinationPairs.add(pairKey);
      existingPendingDestinationUnits.set(
        pairKey,
        (existingPendingDestinationUnits.get(pairKey) ?? 0) + p.proposedQuantity
      );
    } else if (p.status === "approved" || p.status === "modified") {
      approvedDestinationUnits.set(
        pairKey,
        (approvedDestinationUnits.get(pairKey) ?? 0) +
          (p.approvedQuantity ?? p.proposedQuantity)
      );
    }
  }

  for (const alloc of existingAllocations) {
    const prop = proposalById.get(alloc.transferProposalId);
    if (prop?.status === "pending") {
      existingPendingBatchAllocations.set(
        alloc.batchId,
        (existingPendingBatchAllocations.get(alloc.batchId) ?? 0) +
          alloc.allocatedQuantity
      );
    }
  }

  const flatBatches: BatchRecordInput[] = Array.from(
    batchesByPair.values()
  ).flat();

  const matchingResult = generateRedistributionProposals({
    referenceDate,
    facilities: allFacilities.map((f) => ({
      facilityId: f.id,
      code: f.code,
      name: f.name,
      hasColdChain: f.hasColdChain,
      storageCapacityUnits: f.storageCapacityUnits,
    })),
    medicines: allMedicines.map((m) => ({
      medicineId: m.id,
      sku: m.sku,
      name: m.name,
      strength: m.strength,
      formulation: m.formulation,
      storageRequirement: m.storageRequirement,
      unitCost: Number(m.unitCost),
      safetyDays: m.defaultSafetyDays,
    })),
    batches: flatBatches,
    forecasts: forecastContexts,
    expiryPredictions: fefoPredictions,
    routes: allRoutes.map((r) => ({
      originFacilityId: r.originFacilityId,
      destinationFacilityId: r.destinationFacilityId,
      distanceKm: Number(r.distanceKm),
      estimatedDurationMinutes: r.estimatedDurationMinutes,
      source: r.source,
    })),
    existingPendingBatchAllocations,
    existingPendingDestinationUnits,
  });

  let newProposalsCount = 0;
  const existingCodeSet = new Set(existingProposals.map((p) => p.proposalCode));

  for (const prop of matchingResult.proposals) {
    const destPair = `${prop.destinationFacilityId}:${prop.medicineId}`;
    if (!resetProposals && existingPendingDestinationPairs.has(destPair)) {
      continue;
    }

    let finalCode = prop.proposalCode;
    let suffix = 1;
    while (existingCodeSet.has(finalCode)) {
      finalCode = `${prop.proposalCode}-${suffix++}`;
    }
    existingCodeSet.add(finalCode);

    const [inserted] = await db
      .insert(transferProposals)
      .values({
        proposalCode: finalCode,
        sourceFacilityId: prop.sourceFacilityId,
        destinationFacilityId: prop.destinationFacilityId,
        medicineId: prop.medicineId,
        proposedQuantity: prop.proposedQuantity,
        status: "pending",
        estimatedEtaMinutes: prop.estimatedEtaMinutes,
        destinationRiskBefore: prop.destinationRiskBefore,
        sourceRemainingInventory: prop.sourceRemainingInventory,
        destinationCoverageAfterDays: prop.destinationCoverageAfterDays.toFixed(2),
        expiryRiskReductionUnits: prop.expiryRiskReductionUnits,
        priorityScore: prop.priorityScore.toFixed(4),
        originalSnapshot: {
          ...prop,
          proposalCode: finalCode,
        },
      })
      .returning();

    if (inserted && prop.allocations.length > 0) {
      await db.insert(transferAllocations).values(
        prop.allocations.map((a) => ({
          transferProposalId: inserted.id,
          batchId: a.batchId,
          batchNumber: a.batchNumber,
          medicineId: a.medicineId,
          strength: a.strength,
          formulation: a.formulation as typeof transferAllocations.$inferInsert.formulation,
          storageRequirement: a.storageRequirement,
          batchExpiryDate: a.batchExpiryDate,
          allocatedQuantity: a.allocatedQuantity,
        }))
      );
      existingPendingDestinationUnits.set(
        destPair,
        (existingPendingDestinationUnits.get(destPair) ?? 0) +
          prop.proposedQuantity
      );
      newProposalsCount++;
    }
  }

  // 3. Recompute procurement_recommendations (preserving existing draft statuses)
  const existingProcRows = resetProposals
    ? []
    : await db.select().from(procurementRecommendations);
  const existingDraftByPair = new Map(
    existingProcRows
      .filter((r) => r.status === "draft_generated")
      .map((r) => [`${r.facilityId}:${r.medicineId}`, r.draftReference])
  );

  const procRows: Array<typeof procurementRecommendations.$inferInsert> = [];
  for (const fc of forecastContexts) {
    const med = medicineById.get(fc.medicineId);
    const sup = supplierByMedicineId.get(fc.medicineId);
    if (!med || !sup) continue;

    const pairKey = `${fc.facilityId}:${fc.medicineId}`;
    const pendingIn = existingPendingDestinationUnits.get(pairKey) ?? 0;
    const approvedIn = approvedDestinationUnits.get(pairKey) ?? 0;

    const rec = computeProcurementRecommendation({
      facilityId: fc.facilityId,
      medicineId: fc.medicineId,
      supplierId: sup.id,
      forecastDailyDemand: fc.forecastDailyDemand,
      usableInventory: fc.usableInventory,
      confirmedIncomingUnits: fc.confirmedIncomingUnits,
      pendingRedistributionInUnits: pendingIn,
      approvedRedistributionInUnits: approvedIn,
      daysOfCoverage: fc.daysOfCoverage,
      leadTimeDays: sup.leadTimeDays,
      safetyDays: med.defaultSafetyDays,
      minOrderQuantity: sup.minOrderQuantity,
      packSize: sup.packSize,
      unitPrice: Number(sup.unitPrice),
      currencyCode: sup.currencyCode || currencyCode,
    });

    const draftRef = existingDraftByPair.get(pairKey) ?? null;

    procRows.push({
      facilityId: rec.facilityId,
      medicineId: rec.medicineId,
      supplierId: rec.supplierId,
      forecastDailyDemand: rec.forecastDailyDemand.toFixed(4),
      leadTimeDemand: rec.leadTimeDemand.toFixed(2),
      safetyStockUnits: rec.safetyStockUnits,
      usableInventory: rec.usableInventory,
      confirmedIncomingUnits: rec.confirmedIncomingUnits,
      pendingRedistributionInUnits: rec.pendingRedistributionInUnits,
      approvedRedistributionInUnits: rec.approvedRedistributionInUnits,
      rawDeficitWithoutTransfer: rec.rawDeficitWithoutTransfer,
      rawDeficitAfterTransfer: rec.rawDeficitAfterTransfer,
      recommendedQuantityWithoutTransfer:
        rec.recommendedQuantityWithoutTransfer,
      recommendedQuantityAfterTransfer: rec.recommendedQuantityAfterTransfer,
      estimatedCostWithoutTransfer:
        rec.estimatedCostWithoutTransfer.toFixed(2),
      estimatedCostAfterTransfer: rec.estimatedCostAfterTransfer.toFixed(2),
      currencyCode: rec.currencyCode,
      urgency: rec.urgency,
      status:
        draftRef && rec.recommendedQuantityAfterTransfer > 0
          ? "draft_generated"
          : "recommended",
      draftReference:
        draftRef && rec.recommendedQuantityAfterTransfer > 0
          ? draftRef
          : null,
    });
  }

  await db.delete(procurementRecommendations);
  if (procRows.length > 0) {
    await db.insert(procurementRecommendations).values(procRows);
  }

  return {
    referenceDate,
    stockoutCount: stockoutRows.length,
    expiryCount: expiryRows.length,
    newProposalsCount,
    procurementCount: procRows.length,
    rejectedCandidates: matchingResult.rejectedCandidates,
  };
}

/**
 * Scoped incremental recalculation for specific (facilityId, medicineId) pairs
 * updated during a transfer approval, modification, or rejection.
 * Avoids scanning 16,000+ unchanged consumption rows over WAN inside a transaction.
 */
export async function recomputeAffectedPairs(
  db: DbOrTx,
  pairs: Array<{ facilityId: number; medicineId: number }>,
  referenceDate: string = getTodayIsoDate()
): Promise<PipelineRunSummary> {
  const currencyCode = getDefaultCurrencyCode();
  const uniquePairs = Array.from(
    new Map(
      pairs.map((p) => [`${p.facilityId}:${p.medicineId}`, p])
    ).values()
  );

  let stockoutCount = 0;
  let expiryCount = 0;
  let procurementCount = 0;

  for (const { facilityId, medicineId } of uniquePairs) {
    const [med] = await db
      .select()
      .from(medicines)
      .where(eq(medicines.id, medicineId))
      .limit(1);
    const [sup] = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.medicineId, medicineId))
      .limit(1);
    if (!med || !sup) continue;

    const pairBatchesRaw = await db
      .select()
      .from(inventoryBatches)
      .where(
        and(
          eq(inventoryBatches.facilityId, facilityId),
          eq(inventoryBatches.medicineId, medicineId)
        )
      );

    const pairBatches: BatchRecordInput[] = pairBatchesRaw.map((b) => ({
      batchId: b.id,
      batchNumber: b.batchNumber,
      facilityId: b.facilityId,
      medicineId: b.medicineId,
      strength: b.strength,
      formulation: b.formulation,
      storageRequirement: b.storageRequirement,
      onHandQuantity: b.onHandQuantity,
      reservedQuantity: b.reservedQuantity,
      confirmedIncomingQuantity: b.confirmedIncomingQuantity,
      expiryDate: b.expiryDate,
    }));

    const pairConsRaw = await db
      .select()
      .from(consumptionRecords)
      .where(
        and(
          eq(consumptionRecords.facilityId, facilityId),
          eq(consumptionRecords.medicineId, medicineId)
        )
      );

    const dailyConsumptions: DailyConsumptionPoint[] = pairConsRaw.map((c) => ({
      date: c.consumptionDate,
      quantity: c.quantityConsumed,
    }));

    let usableInventory = 0;
    let confirmedIncomingUnits = 0;
    for (const b of pairBatches) {
      usableInventory += computeUsableQuantity(
        b.onHandQuantity,
        b.reservedQuantity
      );
      confirmedIncomingUnits += b.confirmedIncomingQuantity;
    }

    const fc = computeStockoutForecast({
      dailyConsumptions,
      usableInventory,
      leadTimeDays: sup.leadTimeDays,
      safetyDays: med.defaultSafetyDays,
      referenceDate,
    });

    await db
      .delete(stockoutPredictions)
      .where(
        and(
          eq(stockoutPredictions.facilityId, facilityId),
          eq(stockoutPredictions.medicineId, medicineId)
        )
      );
    await db.insert(stockoutPredictions).values({
      facilityId,
      medicineId,
      avg7dDemand: fc.avg7dDemand.toFixed(4),
      avg28dDemand: fc.avg28dDemand.toFixed(4),
      forecastDailyDemand: fc.forecastDailyDemand.toFixed(4),
      demandStdDev: fc.demandStdDev.toFixed(4),
      demandVariabilityCv: fc.demandVariabilityCv.toFixed(4),
      dataCompleteness: fc.dataCompleteness.toFixed(4),
      observationCount: fc.observationCount,
      usableInventory: fc.usableInventory,
      daysOfCoverage:
        fc.daysOfCoverage !== null ? fc.daysOfCoverage.toFixed(2) : null,
      projectedStockoutDate: fc.projectedStockoutDate,
      reorderPoint: fc.reorderPoint,
      safetyStockUnits: fc.safetyStockUnits,
      riskLevel: fc.riskLevel,
      dataConfidence: fc.dataConfidence,
      explanationFactors: fc.explanationFactors,
    });
    stockoutCount++;

    await db
      .delete(expiryPredictions)
      .where(
        and(
          eq(expiryPredictions.facilityId, facilityId),
          eq(expiryPredictions.medicineId, medicineId)
        )
      );
    if (pairBatches.length > 0) {
      const fefo = simulateFefoExpiry({
        batches: pairBatches,
        forecastDailyDemand: fc.forecastDailyDemand,
        unitCost: Number(med.unitCost),
        currencyCode: med.currencyCode || currencyCode,
        referenceDate,
        donorSafetyReserveUnits: fc.safetyStockUnits,
      });
      if (fefo.length > 0) {
        await db.insert(expiryPredictions).values(
          fefo.map((ep) => ({
            batchId: ep.batchId,
            facilityId: ep.facilityId,
            medicineId: ep.medicineId,
            daysToExpiry: ep.daysToExpiry,
            expectedConsumptionBeforeExpiry: ep.expectedConsumptionBeforeExpiry,
            expectedUnconsumedUnits: ep.expectedUnconsumedUnits,
            potentialWastageValue: ep.potentialWastageValue.toFixed(2),
            currencyCode: ep.currencyCode,
            redistributionEligibleUnits: ep.redistributionEligibleUnits,
            riskWindow: ep.riskWindow,
          }))
        );
        expiryCount += fefo.length;
      }
    }

    const destProposals = await db
      .select()
      .from(transferProposals)
      .where(
        and(
          eq(transferProposals.destinationFacilityId, facilityId),
          eq(transferProposals.medicineId, medicineId)
        )
      );

    let pendingIn = 0;
    let approvedIn = 0;
    for (const p of destProposals) {
      if (p.status === "pending") {
        pendingIn += p.proposedQuantity;
      } else if (p.status === "approved" || p.status === "modified") {
        approvedIn += p.approvedQuantity ?? p.proposedQuantity;
      }
    }

    const [existingProc] = await db
      .select()
      .from(procurementRecommendations)
      .where(
        and(
          eq(procurementRecommendations.facilityId, facilityId),
          eq(procurementRecommendations.medicineId, medicineId)
        )
      )
      .limit(1);

    const rec = computeProcurementRecommendation({
      facilityId,
      medicineId,
      supplierId: sup.id,
      forecastDailyDemand: fc.forecastDailyDemand,
      usableInventory: fc.usableInventory,
      confirmedIncomingUnits,
      pendingRedistributionInUnits: pendingIn,
      approvedRedistributionInUnits: approvedIn,
      daysOfCoverage: fc.daysOfCoverage,
      leadTimeDays: sup.leadTimeDays,
      safetyDays: med.defaultSafetyDays,
      minOrderQuantity: sup.minOrderQuantity,
      packSize: sup.packSize,
      unitPrice: Number(sup.unitPrice),
      currencyCode: sup.currencyCode || currencyCode,
    });

    const draftRef =
      existingProc?.status === "draft_generated" &&
      rec.recommendedQuantityAfterTransfer > 0
        ? existingProc.draftReference
        : null;

    await db
      .delete(procurementRecommendations)
      .where(
        and(
          eq(procurementRecommendations.facilityId, facilityId),
          eq(procurementRecommendations.medicineId, medicineId)
        )
      );
    await db.insert(procurementRecommendations).values({
      facilityId: rec.facilityId,
      medicineId: rec.medicineId,
      supplierId: rec.supplierId,
      forecastDailyDemand: rec.forecastDailyDemand.toFixed(4),
      leadTimeDemand: rec.leadTimeDemand.toFixed(2),
      safetyStockUnits: rec.safetyStockUnits,
      usableInventory: rec.usableInventory,
      confirmedIncomingUnits: rec.confirmedIncomingUnits,
      pendingRedistributionInUnits: rec.pendingRedistributionInUnits,
      approvedRedistributionInUnits: rec.approvedRedistributionInUnits,
      rawDeficitWithoutTransfer: rec.rawDeficitWithoutTransfer,
      rawDeficitAfterTransfer: rec.rawDeficitAfterTransfer,
      recommendedQuantityWithoutTransfer:
        rec.recommendedQuantityWithoutTransfer,
      recommendedQuantityAfterTransfer: rec.recommendedQuantityAfterTransfer,
      estimatedCostWithoutTransfer:
        rec.estimatedCostWithoutTransfer.toFixed(2),
      estimatedCostAfterTransfer: rec.estimatedCostAfterTransfer.toFixed(2),
      currencyCode: rec.currencyCode,
      urgency: rec.urgency,
      status: draftRef ? "draft_generated" : "recommended",
      draftReference: draftRef,
    });
    procurementCount++;
  }

  return {
    referenceDate,
    stockoutCount,
    expiryCount,
    newProposalsCount: 0,
    procurementCount,
    rejectedCandidates: [],
  };
}

export async function getRejectedCandidatesSnapshot(
  db: DbOrTx
): Promise<RejectedCandidateReason[]> {
  const referenceDate = getTodayIsoDate();
  const [allFacilities, allMedicines, allSuppliers, allBatches, allStockouts, allExpiry, allRoutes, existingProposals, existingAllocations] =
    await Promise.all([
      db.select().from(facilities),
      db.select().from(medicines),
      db.select().from(suppliers),
      db.select().from(inventoryBatches),
      db.select().from(stockoutPredictions),
      db.select().from(expiryPredictions),
      db.select().from(routeEstimates),
      db.select().from(transferProposals),
      db.select().from(transferAllocations),
    ]);

  const supMap = new Map(allSuppliers.map((s) => [s.medicineId, s]));
  const incomingByPair = new Map<string, number>();
  for (const b of allBatches) {
    const k = `${b.facilityId}:${b.medicineId}`;
    incomingByPair.set(k, (incomingByPair.get(k) ?? 0) + b.confirmedIncomingQuantity);
  }

  const propMap = new Map(existingProposals.map((p) => [p.id, p]));
  const pendingSoft = new Map<number, number>();
  for (const a of existingAllocations) {
    if (propMap.get(a.transferProposalId)?.status === "pending") {
      pendingSoft.set(a.batchId, (pendingSoft.get(a.batchId) ?? 0) + a.allocatedQuantity);
    }
  }

  const out = generateRedistributionProposals({
    referenceDate,
    facilities: allFacilities.map((f) => ({
      facilityId: f.id,
      code: f.code,
      name: f.name,
      hasColdChain: f.hasColdChain,
      storageCapacityUnits: f.storageCapacityUnits,
    })),
    medicines: allMedicines.map((m) => ({
      medicineId: m.id,
      sku: m.sku,
      name: m.name,
      strength: m.strength,
      formulation: m.formulation,
      storageRequirement: m.storageRequirement,
      unitCost: Number(m.unitCost),
      safetyDays: m.defaultSafetyDays,
    })),
    batches: allBatches.map((b) => ({
      batchId: b.id,
      batchNumber: b.batchNumber,
      facilityId: b.facilityId,
      medicineId: b.medicineId,
      strength: b.strength,
      formulation: b.formulation,
      storageRequirement: b.storageRequirement,
      onHandQuantity: b.onHandQuantity,
      reservedQuantity: b.reservedQuantity,
      confirmedIncomingQuantity: b.confirmedIncomingQuantity,
      expiryDate: b.expiryDate,
    })),
    forecasts: allStockouts.map((s) => ({
      facilityId: s.facilityId,
      medicineId: s.medicineId,
      forecastDailyDemand: Number(s.forecastDailyDemand),
      usableInventory: s.usableInventory,
      confirmedIncomingUnits: incomingByPair.get(`${s.facilityId}:${s.medicineId}`) ?? 0,
      daysOfCoverage: s.daysOfCoverage ? Number(s.daysOfCoverage) : null,
      reorderPoint: s.reorderPoint,
      safetyStockUnits: s.safetyStockUnits,
      riskLevel: s.riskLevel,
      leadTimeDays: supMap.get(s.medicineId)?.leadTimeDays ?? 5,
    })),
    expiryPredictions: allExpiry.map((e) => ({
      batchId: e.batchId,
      batchNumber: "",
      facilityId: e.facilityId,
      medicineId: e.medicineId,
      usableQuantity: 0,
      daysToExpiry: e.daysToExpiry,
      expectedConsumptionBeforeExpiry: e.expectedConsumptionBeforeExpiry,
      expectedUnconsumedUnits: e.expectedUnconsumedUnits,
      potentialWastageValue: Number(e.potentialWastageValue),
      currencyCode: e.currencyCode,
      redistributionEligibleUnits: e.redistributionEligibleUnits,
      riskWindow: e.riskWindow,
    })),
    routes: allRoutes.map((r) => ({
      originFacilityId: r.originFacilityId,
      destinationFacilityId: r.destinationFacilityId,
      distanceKm: Number(r.distanceKm),
      estimatedDurationMinutes: r.estimatedDurationMinutes,
      source: r.source,
    })),
    existingPendingBatchAllocations: pendingSoft,
  });

  // Return unique candidate rejections
  const seen = new Set<string>();
  return out.rejectedCandidates.filter((r) => {
    const key = `${r.sourceFacilityCode}:${r.destinationFacilityCode}:${r.medicineSku}:${r.reasonCode}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function ensureSeededDatabase(db: MedrelayDatabase): Promise<boolean> {
  const existing = await db.select({ id: facilities.id }).from(facilities).limit(1);
  return existing.length > 0;
}

export async function getProposalWithAllocations(
  db: DbOrTx,
  proposalId: number
) {
  const [proposal] = await db
    .select()
    .from(transferProposals)
    .where(eq(transferProposals.id, proposalId))
    .limit(1);
  if (!proposal) return null;

  const allocs = await db
    .select()
    .from(transferAllocations)
    .where(eq(transferAllocations.transferProposalId, proposalId));

  return { proposal, allocations: allocs };
}
