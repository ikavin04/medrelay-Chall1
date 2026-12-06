import { computeUsableQuantity } from "@/lib/inventory";
import {
  type BatchRecordInput,
  type FefoExpiryPrediction,
} from "@/redistribution/types";

export function diffDaysIso(fromIsoDate: string, toIsoDate: string): number {
  const fromMs = Date.parse(`${fromIsoDate}T00:00:00Z`);
  const toMs = Date.parse(`${toIsoDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    throw new Error(`Invalid ISO dates for diff: ${fromIsoDate}, ${toIsoDate}`);
  }
  return Math.floor((toMs - fromMs) / 86_400_000);
}

/**
 * Simulates First Expiry, First Out (FEFO) batch consumption for a facility & medicine.
 * Evaluates actual demand before each batch's expiry rather than labeling all near-expiry stock as waste.
 */
export function simulateFefoExpiry(params: {
  batches: BatchRecordInput[];
  forecastDailyDemand: number;
  unitCost: number;
  currencyCode?: string;
  referenceDate: string;
  donorSafetyReserveUnits?: number;
}): FefoExpiryPrediction[] {
  const currencyCode = params.currencyCode ?? "INR";
  const sorted = [...params.batches].sort((a, b) => {
    const cmp = a.expiryDate.localeCompare(b.expiryDate);
    return cmp !== 0 ? cmp : a.batchId - b.batchId;
  });

  let cumulativeConsumedUnits = 0;

  return sorted.map((batch) => {
    const usableQuantity = computeUsableQuantity(
      batch.onHandQuantity,
      batch.reservedQuantity
    );
    const daysToExpiry = diffDaysIso(params.referenceDate, batch.expiryDate);

    let expectedConsumptionBeforeExpiry = 0;
    if (daysToExpiry > 0 && params.forecastDailyDemand > 0 && usableQuantity > 0) {
      const totalDemandBeforeBatchExpiry = Math.floor(
        daysToExpiry * params.forecastDailyDemand
      );
      const remainingDemandForBatch = Math.max(
        0,
        totalDemandBeforeBatchExpiry - cumulativeConsumedUnits
      );
      expectedConsumptionBeforeExpiry = Math.min(
        usableQuantity,
        remainingDemandForBatch
      );
      cumulativeConsumedUnits += expectedConsumptionBeforeExpiry;
    }

    const expectedUnconsumedUnits = Math.max(
      0,
      usableQuantity - expectedConsumptionBeforeExpiry
    );
    const potentialWastageValue =
      Math.round(expectedUnconsumedUnits * params.unitCost * 100) / 100;

    // Eligible for redistribution if still has > 1 day shelf life and is unconsumed locally
    const redistributionEligibleUnits =
      daysToExpiry > 1 ? expectedUnconsumedUnits : 0;

    const riskWindow: FefoExpiryPrediction["riskWindow"] =
      daysToExpiry <= 7 ? "7d" : daysToExpiry <= 30 ? "30d" : "safe";

    return {
      batchId: batch.batchId,
      batchNumber: batch.batchNumber,
      facilityId: batch.facilityId,
      medicineId: batch.medicineId,
      usableQuantity,
      daysToExpiry,
      expectedConsumptionBeforeExpiry,
      expectedUnconsumedUnits,
      potentialWastageValue,
      currencyCode,
      redistributionEligibleUnits,
      riskWindow,
    };
  });
}
