import {
  type expiryPredictions,
  type facilities,
  type inventoryBatches,
  type medicines,
  type procurementRecommendations,
  type routeEstimates,
  type stockoutPredictions,
  type suppliers,
} from "@/database/schema";
import { computeStockoutForecast } from "@/forecasting/engine";
import { type DailyConsumptionPoint, type ForecastResult } from "@/forecasting/types";
import { computeUsableQuantity } from "@/lib/inventory";
import {
  computeProcurementRecommendation,
  type ProcurementRecommendationResult,
} from "@/procurement/calculator";
import { simulateFefoExpiry } from "@/redistribution/fefo-expiry";
import {
  type BatchRecordInput,
  type FacilityContext,
  type FacilityMedicineForecastContext,
  type FefoExpiryPrediction,
  type MedicineContext,
  type RouteInfo,
} from "@/redistribution/types";

export type InventoryBatchRow = typeof inventoryBatches.$inferSelect;
export type FacilityRow = typeof facilities.$inferSelect;
export type MedicineRow = typeof medicines.$inferSelect;
export type SupplierRow = typeof suppliers.$inferSelect;
export type RouteEstimateRow = typeof routeEstimates.$inferSelect;

export type StockoutInsertRow = typeof stockoutPredictions.$inferInsert;
export type ExpiryInsertRow = typeof expiryPredictions.$inferInsert;
export type ProcurementInsertRow = typeof procurementRecommendations.$inferInsert;

export function toBatchRecordInput(batch: InventoryBatchRow): BatchRecordInput {
  return {
    batchId: batch.id,
    batchNumber: batch.batchNumber,
    facilityId: batch.facilityId,
    medicineId: batch.medicineId,
    strength: batch.strength,
    formulation: batch.formulation,
    storageRequirement: batch.storageRequirement,
    onHandQuantity: batch.onHandQuantity,
    reservedQuantity: batch.reservedQuantity,
    confirmedIncomingQuantity: batch.confirmedIncomingQuantity,
    expiryDate: batch.expiryDate,
  };
}

export function toFacilityMatcherInput(facility: FacilityRow): FacilityContext {
  return {
    facilityId: facility.id,
    code: facility.code,
    name: facility.name,
    hasColdChain: facility.hasColdChain,
    storageCapacityUnits: facility.storageCapacityUnits,
  };
}

export function toMedicineMatcherInput(medicine: MedicineRow): MedicineContext {
  return {
    medicineId: medicine.id,
    sku: medicine.sku,
    name: medicine.name,
    strength: medicine.strength,
    formulation: medicine.formulation,
    storageRequirement: medicine.storageRequirement,
    unitCost: Number(medicine.unitCost),
    safetyDays: medicine.defaultSafetyDays,
  };
}

export function toRouteMatcherInput(route: RouteEstimateRow): RouteInfo {
  return {
    originFacilityId: route.originFacilityId,
    destinationFacilityId: route.destinationFacilityId,
    distanceKm: Number(route.distanceKm),
    estimatedDurationMinutes: route.estimatedDurationMinutes,
    source: route.source,
  };
}

export function summarizePairBatchInventory(batches: BatchRecordInput[]): {
  usableInventory: number;
  confirmedIncomingUnits: number;
} {
  let usableInventory = 0;
  let confirmedIncomingUnits = 0;
  for (const batch of batches) {
    usableInventory += computeUsableQuantity(
      batch.onHandQuantity,
      batch.reservedQuantity
    );
    confirmedIncomingUnits += batch.confirmedIncomingQuantity;
  }
  return { usableInventory, confirmedIncomingUnits };
}

export function buildStockoutPredictionRow(
  facilityId: number,
  medicineId: number,
  forecast: ForecastResult
): StockoutInsertRow {
  return {
    facilityId,
    medicineId,
    avg7dDemand: forecast.avg7dDemand.toFixed(4),
    avg28dDemand: forecast.avg28dDemand.toFixed(4),
    forecastDailyDemand: forecast.forecastDailyDemand.toFixed(4),
    demandStdDev: forecast.demandStdDev.toFixed(4),
    demandVariabilityCv: forecast.demandVariabilityCv.toFixed(4),
    dataCompleteness: forecast.dataCompleteness.toFixed(4),
    observationCount: forecast.observationCount,
    usableInventory: forecast.usableInventory,
    daysOfCoverage:
      forecast.daysOfCoverage !== null
        ? forecast.daysOfCoverage.toFixed(2)
        : null,
    projectedStockoutDate: forecast.projectedStockoutDate,
    reorderPoint: forecast.reorderPoint,
    safetyStockUnits: forecast.safetyStockUnits,
    riskLevel: forecast.riskLevel,
    dataConfidence: forecast.dataConfidence,
    explanationFactors: forecast.explanationFactors,
  };
}

export function buildExpiryPredictionRow(ep: FefoExpiryPrediction): ExpiryInsertRow {
  return {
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
  };
}

export function buildProcurementRecommendationRow(
  rec: ProcurementRecommendationResult,
  existingDraftReference: string | null
): ProcurementInsertRow {
  const keepDraft =
    existingDraftReference !== null && rec.recommendedQuantityAfterTransfer > 0;
  return {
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
    recommendedQuantityWithoutTransfer: rec.recommendedQuantityWithoutTransfer,
    recommendedQuantityAfterTransfer: rec.recommendedQuantityAfterTransfer,
    estimatedCostWithoutTransfer: rec.estimatedCostWithoutTransfer.toFixed(2),
    estimatedCostAfterTransfer: rec.estimatedCostAfterTransfer.toFixed(2),
    currencyCode: rec.currencyCode,
    urgency: rec.urgency,
    status: keepDraft ? "draft_generated" : "recommended",
    draftReference: keepDraft ? existingDraftReference : null,
  };
}

export interface EvaluatedPairIntelligence {
  stockoutRow: StockoutInsertRow;
  forecastContext: FacilityMedicineForecastContext;
  fefoPredictions: FefoExpiryPrediction[];
  expiryRows: ExpiryInsertRow[];
}

/**
 * Evaluates stockout forecast and FEFO batch expiry cleanly for one (facility, medicine) pair.
 */
export function evaluateFacilityMedicinePair(params: {
  facilityId: number;
  medicine: MedicineRow;
  supplier: SupplierRow;
  batches: BatchRecordInput[];
  dailyConsumptions: DailyConsumptionPoint[];
  referenceDate: string;
  defaultCurrencyCode: string;
}): EvaluatedPairIntelligence {
  const { facilityId, medicine, supplier, batches, dailyConsumptions, referenceDate } =
    params;
  const { usableInventory, confirmedIncomingUnits } =
    summarizePairBatchInventory(batches);

  const forecast = computeStockoutForecast({
    dailyConsumptions,
    usableInventory,
    leadTimeDays: supplier.leadTimeDays,
    safetyDays: medicine.defaultSafetyDays,
    referenceDate,
  });

  const stockoutRow = buildStockoutPredictionRow(
    facilityId,
    medicine.id,
    forecast
  );

  const forecastContext: FacilityMedicineForecastContext = {
    facilityId,
    medicineId: medicine.id,
    forecastDailyDemand: forecast.forecastDailyDemand,
    usableInventory: forecast.usableInventory,
    confirmedIncomingUnits,
    daysOfCoverage: forecast.daysOfCoverage,
    reorderPoint: forecast.reorderPoint,
    safetyStockUnits: forecast.safetyStockUnits,
    riskLevel: forecast.riskLevel,
    leadTimeDays: supplier.leadTimeDays,
  };

  const fefoPredictions =
    batches.length > 0
      ? simulateFefoExpiry({
          batches,
          forecastDailyDemand: forecast.forecastDailyDemand,
          unitCost: Number(medicine.unitCost),
          currencyCode: medicine.currencyCode || params.defaultCurrencyCode,
          referenceDate,
          donorSafetyReserveUnits: forecast.safetyStockUnits,
        })
      : [];

  return {
    stockoutRow,
    forecastContext,
    fefoPredictions,
    expiryRows: fefoPredictions.map(buildExpiryPredictionRow),
  };
}

export function computePairProcurementInsert(params: {
  forecastContext: FacilityMedicineForecastContext;
  medicine: MedicineRow;
  supplier: SupplierRow;
  pendingRedistributionInUnits: number;
  approvedRedistributionInUnits: number;
  existingDraftReference: string | null;
  defaultCurrencyCode: string;
}): ProcurementInsertRow {
  const { forecastContext, medicine, supplier } = params;
  const rec = computeProcurementRecommendation({
    facilityId: forecastContext.facilityId,
    medicineId: forecastContext.medicineId,
    supplierId: supplier.id,
    forecastDailyDemand: forecastContext.forecastDailyDemand,
    usableInventory: forecastContext.usableInventory,
    confirmedIncomingUnits: forecastContext.confirmedIncomingUnits,
    pendingRedistributionInUnits: params.pendingRedistributionInUnits,
    approvedRedistributionInUnits: params.approvedRedistributionInUnits,
    daysOfCoverage: forecastContext.daysOfCoverage,
    leadTimeDays: supplier.leadTimeDays,
    safetyDays: medicine.defaultSafetyDays,
    minOrderQuantity: supplier.minOrderQuantity,
    packSize: supplier.packSize,
    unitPrice: Number(supplier.unitPrice),
    currencyCode: supplier.currencyCode || params.defaultCurrencyCode,
  });
  return buildProcurementRecommendationRow(rec, params.existingDraftReference);
}
