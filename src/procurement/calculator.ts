export type ProcurementUrgency = "immediate" | "urgent" | "planned" | "none";

export interface ProcurementInput {
  facilityId: number;
  medicineId: number;
  supplierId: number;
  forecastDailyDemand: number;
  usableInventory: number;
  confirmedIncomingUnits: number;
  /** Pending redistribution proposals targeting this facility (kept separate from confirmed stock). */
  pendingRedistributionInUnits: number;
  /** Informational count of already approved/completed redistribution units reflected in usableInventory. */
  approvedRedistributionInUnits?: number;
  daysOfCoverage: number | null;
  leadTimeDays: number;
  safetyDays: number;
  minOrderQuantity: number;
  packSize: number;
  unitPrice: number;
  currencyCode?: string;
  reviewCycleDays?: number;
}

export interface ProcurementRecommendationResult {
  facilityId: number;
  medicineId: number;
  supplierId: number;
  forecastDailyDemand: number;
  leadTimeDemand: number;
  safetyStockUnits: number;
  reorderPoint: number;
  targetStockUnits: number;
  usableInventory: number;
  confirmedIncomingUnits: number;
  pendingRedistributionInUnits: number;
  approvedRedistributionInUnits: number;
  rawDeficitWithoutTransfer: number;
  rawDeficitAfterTransfer: number;
  recommendedQuantityWithoutTransfer: number;
  recommendedQuantityAfterTransfer: number;
  estimatedCostWithoutTransfer: number;
  estimatedCostAfterTransfer: number;
  estimatedSavingsWithTransfer: number;
  currencyCode: string;
  urgency: ProcurementUrgency;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Applies supplier Minimum Order Quantity (MOQ) and rounds upward to supplier pack size.
 * Returns 0 when rawDeficit <= 0 so zero-need items never generate orders.
 */
export function applyMoqAndPackRounding(
  rawDeficit: number,
  minOrderQuantity: number,
  packSize: number
): number {
  if (!Number.isInteger(minOrderQuantity) || minOrderQuantity <= 0) {
    throw new Error("minOrderQuantity must be a positive integer.");
  }
  if (!Number.isInteger(packSize) || packSize <= 0) {
    throw new Error("packSize must be a positive integer.");
  }
  if (rawDeficit <= 0) {
    return 0;
  }
  const atLeastMoq = Math.max(Math.ceil(rawDeficit), minOrderQuantity);
  return Math.ceil(atLeastMoq / packSize) * packSize;
}

/**
 * Computes procurement requirements cleanly separating:
 * 1) Scenario without pending redistribution
 * 2) Scenario after proposed pending redistribution
 * Approved transfers are already reflected in usableInventory and are never double-counted.
 */
export function computeProcurementRecommendation(
  input: ProcurementInput
): ProcurementRecommendationResult {
  if (input.usableInventory < 0 || input.confirmedIncomingUnits < 0) {
    throw new Error("Inventory quantities cannot be negative.");
  }
  if (input.pendingRedistributionInUnits < 0) {
    throw new Error("pendingRedistributionInUnits cannot be negative.");
  }
  if (input.forecastDailyDemand < 0 || input.unitPrice < 0) {
    throw new Error("Demand and unit price cannot be negative.");
  }

  const currencyCode = input.currencyCode ?? "INR";
  const reviewCycleDays = input.reviewCycleDays ?? 7;

  const leadTimeDemand = round2(input.forecastDailyDemand * input.leadTimeDays);
  const safetyStockUnits = Math.ceil(
    input.forecastDailyDemand * input.safetyDays
  );
  const reorderPoint = Math.ceil(leadTimeDemand) + safetyStockUnits;
  const targetStockUnits =
    input.forecastDailyDemand > 0
      ? reorderPoint + Math.ceil(input.forecastDailyDemand * reviewCycleDays)
      : 0;

  const confirmedSupply = input.usableInventory + input.confirmedIncomingUnits;
  const needsReorder =
    input.forecastDailyDemand > 0 && confirmedSupply <= reorderPoint;

  const rawDeficitWithoutTransfer = needsReorder
    ? Math.max(0, targetStockUnits - confirmedSupply)
    : 0;

  const supplyAfterPendingTransfer =
    confirmedSupply + input.pendingRedistributionInUnits;
  const needsReorderAfterTransfer =
    input.forecastDailyDemand > 0 &&
    supplyAfterPendingTransfer <= reorderPoint;

  const rawDeficitAfterTransfer = needsReorderAfterTransfer
    ? Math.max(0, targetStockUnits - supplyAfterPendingTransfer)
    : 0;

  const recommendedQuantityWithoutTransfer = applyMoqAndPackRounding(
    rawDeficitWithoutTransfer,
    input.minOrderQuantity,
    input.packSize
  );

  const recommendedQuantityAfterTransfer = applyMoqAndPackRounding(
    rawDeficitAfterTransfer,
    input.minOrderQuantity,
    input.packSize
  );

  const estimatedCostWithoutTransfer = round2(
    recommendedQuantityWithoutTransfer * input.unitPrice
  );
  const estimatedCostAfterTransfer = round2(
    recommendedQuantityAfterTransfer * input.unitPrice
  );
  const estimatedSavingsWithTransfer = round2(
    Math.max(0, estimatedCostWithoutTransfer - estimatedCostAfterTransfer)
  );

  let urgency: ProcurementUrgency = "none";
  if (recommendedQuantityWithoutTransfer > 0) {
    if (
      input.daysOfCoverage !== null &&
      input.daysOfCoverage <= input.leadTimeDays
    ) {
      urgency = "immediate";
    } else if (
      input.daysOfCoverage !== null &&
      input.daysOfCoverage <= input.leadTimeDays + input.safetyDays
    ) {
      urgency = "urgent";
    } else {
      urgency = "planned";
    }
  }

  return {
    facilityId: input.facilityId,
    medicineId: input.medicineId,
    supplierId: input.supplierId,
    forecastDailyDemand: input.forecastDailyDemand,
    leadTimeDemand,
    safetyStockUnits,
    reorderPoint,
    targetStockUnits,
    usableInventory: input.usableInventory,
    confirmedIncomingUnits: input.confirmedIncomingUnits,
    pendingRedistributionInUnits: input.pendingRedistributionInUnits,
    approvedRedistributionInUnits: input.approvedRedistributionInUnits ?? 0,
    rawDeficitWithoutTransfer,
    rawDeficitAfterTransfer,
    recommendedQuantityWithoutTransfer,
    recommendedQuantityAfterTransfer,
    estimatedCostWithoutTransfer,
    estimatedCostAfterTransfer,
    estimatedSavingsWithTransfer,
    currencyCode,
    urgency,
  };
}
