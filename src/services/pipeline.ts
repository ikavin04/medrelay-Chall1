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
import { type DailyConsumptionPoint } from "@/forecasting/types";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { generateRedistributionProposals } from "@/redistribution/matcher";
import {
  type BatchRecordInput,
  type FacilityMedicineForecastContext,
  type FefoExpiryPrediction,
  type RedistributionProposalPlan,
  type RejectedCandidateReason,
} from "@/redistribution/types";
import {
  buildProcurementRecommendationRow,
  computePairProcurementInsert,
  evaluateFacilityMedicinePair,
  type ExpiryInsertRow,
  type MedicineRow,
  type ProcurementInsertRow,
  type StockoutInsertRow,
  type SupplierRow,
  toBatchRecordInput,
  toFacilityMatcherInput,
  toMedicineMatcherInput,
  toRouteMatcherInput,
} from "@/services/pipeline-helpers";
import { computeProcurementRecommendation } from "@/procurement/calculator";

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

function summarizeProposalState(
  existingProposals: Array<typeof transferProposals.$inferSelect>,
  existingAllocations: Array<typeof transferAllocations.$inferSelect>
) {
  const proposalById = new Map(existingProposals.map((p) => [p.id, p]));
  const pendingBatchAllocations = new Map<number, number>();
  const pendingDestinationUnits = new Map<string, number>();
  const pendingDestinationPairs = new Set<string>();
  const approvedDestinationUnits = new Map<string, number>();

  for (const p of existingProposals) {
    const pairKey = `${p.destinationFacilityId}:${p.medicineId}`;
    if (p.status === "pending") {
      pendingDestinationPairs.add(pairKey);
      pendingDestinationUnits.set(
        pairKey,
        (pendingDestinationUnits.get(pairKey) ?? 0) + p.proposedQuantity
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
    if (proposalById.get(alloc.transferProposalId)?.status === "pending") {
      pendingBatchAllocations.set(
        alloc.batchId,
        (pendingBatchAllocations.get(alloc.batchId) ?? 0) +
          alloc.allocatedQuantity
      );
    }
  }

  return {
    pendingBatchAllocations,
    pendingDestinationUnits,
    pendingDestinationPairs,
    approvedDestinationUnits,
    existingCodes: new Set(existingProposals.map((p) => p.proposalCode)),
  };
}

async function persistNewTransferProposals(
  db: DbOrTx,
  candidates: RedistributionProposalPlan[],
  state: ReturnType<typeof summarizeProposalState>,
  resetProposals: boolean
): Promise<number> {
  let insertedCount = 0;

  for (const prop of candidates) {
    const destPair = `${prop.destinationFacilityId}:${prop.medicineId}`;
    if (!resetProposals && state.pendingDestinationPairs.has(destPair)) {
      continue;
    }

    let finalCode = prop.proposalCode;
    let suffix = 1;
    while (state.existingCodes.has(finalCode)) {
      finalCode = `${prop.proposalCode}-${suffix++}`;
    }
    state.existingCodes.add(finalCode);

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
        destinationCoverageAfterDays:
          prop.destinationCoverageAfterDays.toFixed(2),
        expiryRiskReductionUnits: prop.expiryRiskReductionUnits,
        priorityScore: prop.priorityScore.toFixed(4),
        originalSnapshot: { ...prop, proposalCode: finalCode },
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
          formulation:
            a.formulation as typeof transferAllocations.$inferInsert.formulation,
          storageRequirement: a.storageRequirement,
          batchExpiryDate: a.batchExpiryDate,
          allocatedQuantity: a.allocatedQuantity,
        }))
      );
      state.pendingDestinationUnits.set(
        destPair,
        (state.pendingDestinationUnits.get(destPair) ?? 0) +
          prop.proposedQuantity
      );
      insertedCount++;
    }
  }

  return insertedCount;
}

function buildPairLookupMaps(
  allConsumption: Array<typeof consumptionRecords.$inferSelect>,
  allBatches: Array<typeof inventoryBatches.$inferSelect>
) {
  const consumptionMap = new Map<string, DailyConsumptionPoint[]>();
  for (const row of allConsumption) {
    const key = `${row.facilityId}:${row.medicineId}`;
    const list = consumptionMap.get(key) ?? [];
    list.push({ date: row.consumptionDate, quantity: row.quantityConsumed });
    consumptionMap.set(key, list);
  }

  const batchesByPair = new Map<string, BatchRecordInput[]>();
  const activePairs = new Set<string>();
  for (const b of allBatches) {
    const key = `${b.facilityId}:${b.medicineId}`;
    activePairs.add(key);
    const arr = batchesByPair.get(key) ?? [];
    arr.push(toBatchRecordInput(b));
    batchesByPair.set(key, arr);
  }
  for (const key of consumptionMap.keys()) {
    activePairs.add(key);
  }

  return { consumptionMap, batchesByPair, activePairs };
}

function evaluateAllActivePairs(params: {
  activePairs: Set<string>;
  batchesByPair: Map<string, BatchRecordInput[]>;
  consumptionMap: Map<string, DailyConsumptionPoint[]>;
  medicineById: Map<number, MedicineRow>;
  supplierByMedicineId: Map<number, SupplierRow>;
  referenceDate: string;
  currencyCode: string;
}) {
  const stockoutRows: StockoutInsertRow[] = [];
  const forecastContexts: FacilityMedicineForecastContext[] = [];
  const expiryRows: ExpiryInsertRow[] = [];
  const fefoPredictions: FefoExpiryPrediction[] = [];

  for (const pairKey of params.activePairs) {
    const [facIdStr, medIdStr] = pairKey.split(":");
    const facilityId = Number(facIdStr);
    const medicineId = Number(medIdStr);
    const med = params.medicineById.get(medicineId);
    const sup = params.supplierByMedicineId.get(medicineId);
    if (!med || !sup) continue;

    const evaluated = evaluateFacilityMedicinePair({
      facilityId,
      medicine: med,
      supplier: sup,
      batches: params.batchesByPair.get(pairKey) ?? [],
      dailyConsumptions: params.consumptionMap.get(pairKey) ?? [],
      referenceDate: params.referenceDate,
      defaultCurrencyCode: params.currencyCode,
    });

    stockoutRows.push(evaluated.stockoutRow);
    forecastContexts.push(evaluated.forecastContext);
    fefoPredictions.push(...evaluated.fefoPredictions);
    expiryRows.push(...evaluated.expiryRows);
  }

  return { stockoutRows, forecastContexts, expiryRows, fefoPredictions };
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
  const { consumptionMap, batchesByPair, activePairs } = buildPairLookupMaps(
    allConsumption,
    allBatches
  );

  const evaluated = evaluateAllActivePairs({
    activePairs,
    batchesByPair,
    consumptionMap,
    medicineById,
    supplierByMedicineId,
    referenceDate,
    currencyCode,
  });

  await db.delete(stockoutPredictions);
  if (evaluated.stockoutRows.length > 0) {
    await db.insert(stockoutPredictions).values(evaluated.stockoutRows);
  }

  await db.delete(expiryPredictions);
  if (evaluated.expiryRows.length > 0) {
    await db.insert(expiryPredictions).values(evaluated.expiryRows);
  }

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
  const proposalState = summarizeProposalState(
    existingProposals,
    existingAllocations
  );

  const matchingResult = generateRedistributionProposals({
    referenceDate,
    facilities: allFacilities.map(toFacilityMatcherInput),
    medicines: allMedicines.map(toMedicineMatcherInput),
    batches: Array.from(batchesByPair.values()).flat(),
    forecasts: evaluated.forecastContexts,
    expiryPredictions: evaluated.fefoPredictions,
    routes: allRoutes.map(toRouteMatcherInput),
    existingPendingBatchAllocations: proposalState.pendingBatchAllocations,
    existingPendingDestinationUnits: proposalState.pendingDestinationUnits,
  });

  const newProposalsCount = await persistNewTransferProposals(
    db,
    matchingResult.proposals,
    proposalState,
    resetProposals
  );

  const existingProcRows = resetProposals
    ? []
    : await db.select().from(procurementRecommendations);
  const existingDraftByPair = new Map(
    existingProcRows
      .filter((r) => r.status === "draft_generated")
      .map((r) => [`${r.facilityId}:${r.medicineId}`, r.draftReference])
  );

  const procRows: ProcurementInsertRow[] = [];
  for (const fc of evaluated.forecastContexts) {
    const med = medicineById.get(fc.medicineId);
    const sup = supplierByMedicineId.get(fc.medicineId);
    if (!med || !sup) continue;

    const pairKey = `${fc.facilityId}:${fc.medicineId}`;
    procRows.push(
      computePairProcurementInsert({
        forecastContext: fc,
        medicine: med,
        supplier: sup,
        pendingRedistributionInUnits:
          proposalState.pendingDestinationUnits.get(pairKey) ?? 0,
        approvedRedistributionInUnits:
          proposalState.approvedDestinationUnits.get(pairKey) ?? 0,
        existingDraftReference: existingDraftByPair.get(pairKey) ?? null,
        defaultCurrencyCode: currencyCode,
      })
    );
  }

  await db.delete(procurementRecommendations);
  if (procRows.length > 0) {
    await db.insert(procurementRecommendations).values(procRows);
  }

  return {
    referenceDate,
    stockoutCount: evaluated.stockoutRows.length,
    expiryCount: evaluated.expiryRows.length,
    newProposalsCount,
    procurementCount: procRows.length,
    rejectedCandidates: matchingResult.rejectedCandidates,
  };
}

async function persistSinglePairEvaluation(
  db: DbOrTx,
  facilityId: number,
  medicineId: number,
  evaluated: ReturnType<typeof evaluateFacilityMedicinePair>,
  procInsert: ProcurementInsertRow
): Promise<{ expiryCount: number }> {
  await db
    .delete(stockoutPredictions)
    .where(
      and(
        eq(stockoutPredictions.facilityId, facilityId),
        eq(stockoutPredictions.medicineId, medicineId)
      )
    );
  await db.insert(stockoutPredictions).values(evaluated.stockoutRow);

  await db
    .delete(expiryPredictions)
    .where(
      and(
        eq(expiryPredictions.facilityId, facilityId),
        eq(expiryPredictions.medicineId, medicineId)
      )
    );
  let expiryCount = 0;
  if (evaluated.expiryRows.length > 0) {
    await db.insert(expiryPredictions).values(evaluated.expiryRows);
    expiryCount = evaluated.expiryRows.length;
  }

  await db
    .delete(procurementRecommendations)
    .where(
      and(
        eq(procurementRecommendations.facilityId, facilityId),
        eq(procurementRecommendations.medicineId, medicineId)
      )
    );
  await db.insert(procurementRecommendations).values(procInsert);

  return { expiryCount };
}

async function recomputeSingleAffectedPair(
  db: DbOrTx,
  facilityId: number,
  medicineId: number,
  referenceDate: string,
  currencyCode: string
): Promise<{ stockoutCount: number; expiryCount: number; procurementCount: number }> {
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
  if (!med || !sup) {
    return { stockoutCount: 0, expiryCount: 0, procurementCount: 0 };
  }

  const pairBatchesRaw = await db
    .select()
    .from(inventoryBatches)
    .where(
      and(
        eq(inventoryBatches.facilityId, facilityId),
        eq(inventoryBatches.medicineId, medicineId)
      )
    );
  const pairConsRaw = await db
    .select()
    .from(consumptionRecords)
    .where(
      and(
        eq(consumptionRecords.facilityId, facilityId),
        eq(consumptionRecords.medicineId, medicineId)
      )
    );
  const destProposals = await db
    .select()
    .from(transferProposals)
    .where(
      and(
        eq(transferProposals.destinationFacilityId, facilityId),
        eq(transferProposals.medicineId, medicineId)
      )
    );
  const existingProcRows = await db
    .select()
    .from(procurementRecommendations)
    .where(
      and(
        eq(procurementRecommendations.facilityId, facilityId),
        eq(procurementRecommendations.medicineId, medicineId)
      )
    )
    .limit(1);

  const evaluated = evaluateFacilityMedicinePair({
    facilityId,
    medicine: med,
    supplier: sup,
    batches: pairBatchesRaw.map(toBatchRecordInput),
    dailyConsumptions: pairConsRaw.map((c) => ({
      date: c.consumptionDate,
      quantity: c.quantityConsumed,
    })),
    referenceDate,
    defaultCurrencyCode: currencyCode,
  });

  let pendingIn = 0;
  let approvedIn = 0;
  for (const p of destProposals) {
    if (p.status === "pending") {
      pendingIn += p.proposedQuantity;
    } else if (p.status === "approved" || p.status === "modified") {
      approvedIn += p.approvedQuantity ?? p.proposedQuantity;
    }
  }

  const existingProc = existingProcRows[0];
  const rec = computeProcurementRecommendation({
    facilityId,
    medicineId,
    supplierId: sup.id,
    forecastDailyDemand: evaluated.forecastContext.forecastDailyDemand,
    usableInventory: evaluated.forecastContext.usableInventory,
    confirmedIncomingUnits: evaluated.forecastContext.confirmedIncomingUnits,
    pendingRedistributionInUnits: pendingIn,
    approvedRedistributionInUnits: approvedIn,
    daysOfCoverage: evaluated.forecastContext.daysOfCoverage,
    leadTimeDays: sup.leadTimeDays,
    safetyDays: med.defaultSafetyDays,
    minOrderQuantity: sup.minOrderQuantity,
    packSize: sup.packSize,
    unitPrice: Number(sup.unitPrice),
    currencyCode: sup.currencyCode || currencyCode,
  });

  const procInsert = buildProcurementRecommendationRow(
    rec,
    existingProc?.status === "draft_generated"
      ? existingProc.draftReference
      : null
  );
  const { expiryCount } = await persistSinglePairEvaluation(
    db,
    facilityId,
    medicineId,
    evaluated,
    procInsert
  );

  return { stockoutCount: 1, expiryCount, procurementCount: 1 };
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
    new Map(pairs.map((p) => [`${p.facilityId}:${p.medicineId}`, p])).values()
  );

  let stockoutCount = 0;
  let expiryCount = 0;
  let procurementCount = 0;

  for (const { facilityId, medicineId } of uniquePairs) {
    const counts = await recomputeSingleAffectedPair(
      db,
      facilityId,
      medicineId,
      referenceDate,
      currencyCode
    );
    stockoutCount += counts.stockoutCount;
    expiryCount += counts.expiryCount;
    procurementCount += counts.procurementCount;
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
  const [
    allFacilities,
    allMedicines,
    allSuppliers,
    allBatches,
    allStockouts,
    allExpiry,
    allRoutes,
    existingProposals,
    existingAllocations,
  ] = await Promise.all([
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
    incomingByPair.set(
      k,
      (incomingByPair.get(k) ?? 0) + b.confirmedIncomingQuantity
    );
  }

  const propState = summarizeProposalState(
    existingProposals,
    existingAllocations
  );

  const out = generateRedistributionProposals({
    referenceDate,
    facilities: allFacilities.map(toFacilityMatcherInput),
    medicines: allMedicines.map(toMedicineMatcherInput),
    batches: allBatches.map(toBatchRecordInput),
    forecasts: allStockouts.map((s) => ({
      facilityId: s.facilityId,
      medicineId: s.medicineId,
      forecastDailyDemand: Number(s.forecastDailyDemand),
      usableInventory: s.usableInventory,
      confirmedIncomingUnits:
        incomingByPair.get(`${s.facilityId}:${s.medicineId}`) ?? 0,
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
    routes: allRoutes.map(toRouteMatcherInput),
    existingPendingBatchAllocations: propState.pendingBatchAllocations,
  });

  const seen = new Set<string>();
  return out.rejectedCandidates.filter((r) => {
    const key = `${r.sourceFacilityCode}:${r.destinationFacilityCode}:${r.medicineSku}:${r.reasonCode}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function ensureSeededDatabase(
  db: MedrelayDatabase
): Promise<boolean> {
  const existing = await db
    .select({ id: facilities.id })
    .from(facilities)
    .limit(1);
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
