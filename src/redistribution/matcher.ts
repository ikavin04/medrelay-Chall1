import { computeUsableQuantity } from "@/lib/inventory";
import { diffDaysIso } from "@/redistribution/fefo-expiry";
import {
  type BatchAllocationPlan,
  type BatchRecordInput,
  type FacilityContext,
  type FacilityMedicineForecastContext,
  type FefoExpiryPrediction,
  type MedicineContext,
  type RedistributionEngineOutput,
  type RedistributionProposalPlan,
  type RejectedCandidateReason,
  type RouteInfo,
} from "@/redistribution/types";

export const TRANSIT_HANDLING_BUFFER_MINUTES = 120;
const DONOR_MIN_RESERVE_DAYS = 14;

export interface RedistributionEngineInput {
  referenceDate: string;
  facilities: FacilityContext[];
  medicines: MedicineContext[];
  batches: BatchRecordInput[];
  forecasts: FacilityMedicineForecastContext[];
  expiryPredictions: FefoExpiryPrediction[];
  routes: RouteInfo[];
  /** Existing pending soft allocations by batchId so we never double-allocate donor stock. */
  existingPendingBatchAllocations?: Map<number, number>;
  /** Existing pending incoming units per `${destinationFacilityId}:${medicineId}` */
  existingPendingDestinationUnits?: Map<string, number>;
}

function riskUrgencyWeight(risk: FacilityMedicineForecastContext["riskLevel"]): number {
  switch (risk) {
    case "critical":
      return 100;
    case "high":
      return 60;
    case "moderate":
      return 25;
    case "low":
      return 0;
  }
}

/**
 * Deterministic, explainable greedy redistribution matcher.
 * Note: Intentionally transparent greedy matching (not claimed to be globally optimal MILP);
 * modularly replaceable behind this function signature.
 */
export function generateRedistributionProposals(
  input: RedistributionEngineInput
): RedistributionEngineOutput {
  const facilityMap = new Map(input.facilities.map((f) => [f.facilityId, f]));
  const medicineMap = new Map(input.medicines.map((m) => [m.medicineId, m]));
  const expiryMap = new Map(
    input.expiryPredictions.map((e) => [e.batchId, e])
  );
  const routeMap = new Map(
    input.routes.map((r) => [
      `${r.originFacilityId}:${r.destinationFacilityId}`,
      r,
    ])
  );

  const softAllocatedByBatch = new Map<number, number>(
    input.existingPendingBatchAllocations ?? []
  );
  const pendingInboundByKey = new Map<string, number>(
    input.existingPendingDestinationUnits ?? []
  );

  // Group batches by `${facilityId}:${medicineId}` sorted strictly FEFO
  const batchesByFacilityMedicine = new Map<string, BatchRecordInput[]>();
  for (const batch of input.batches) {
    const key = `${batch.facilityId}:${batch.medicineId}`;
    const arr = batchesByFacilityMedicine.get(key) ?? [];
    arr.push(batch);
    batchesByFacilityMedicine.set(key, arr);
  }
  for (const list of batchesByFacilityMedicine.values()) {
    list.sort((a, b) => {
      const cmp = a.expiryDate.localeCompare(b.expiryDate);
      return cmp !== 0 ? cmp : a.batchId - b.batchId;
    });
  }

  // Track donor usable remaining dynamically across greedy iterations
  const forecastMap = new Map<string, FacilityMedicineForecastContext>();
  for (const f of input.forecasts) {
    forecastMap.set(`${f.facilityId}:${f.medicineId}`, f);
  }

  // 1. Identify destination facilities with predicted shortages
  const shortageDestinations = input.forecasts
    .filter(
      (fc) =>
        fc.forecastDailyDemand > 0 &&
        (fc.riskLevel === "critical" ||
          fc.riskLevel === "high" ||
          fc.usableInventory < fc.reorderPoint)
    )
    .sort((a, b) => {
      const wDiff =
        riskUrgencyWeight(b.riskLevel) - riskUrgencyWeight(a.riskLevel);
      if (wDiff !== 0) return wDiff;
      const aCov = a.daysOfCoverage ?? 999;
      const bCov = b.daysOfCoverage ?? 999;
      if (aCov !== bCov) return aCov - bCov;
      return a.facilityId - b.facilityId || a.medicineId - b.medicineId;
    });

  const proposals: RedistributionProposalPlan[] = [];
  const rejectedCandidates: RejectedCandidateReason[] = [];
  let sequence = 1;

  for (const destForecast of shortageDestinations) {
    const destFacility = facilityMap.get(destForecast.facilityId);
    const medicine = medicineMap.get(destForecast.medicineId);
    if (!destFacility || !medicine) continue;

    const destKey = `${destForecast.facilityId}:${destForecast.medicineId}`;
    const alreadyInbound = pendingInboundByKey.get(destKey) ?? 0;

    // Target stock: bring destination to leadTime + safetyDays + 7d buffer (capped to avoid overstocking)
    const targetDays = Math.min(
      21,
      Math.max(
        medicine.safetyDays + 7,
        destForecast.leadTimeDays + medicine.safetyDays
      )
    );
    const targetUnits = Math.ceil(destForecast.forecastDailyDemand * targetDays);
    let remainingDeficit = Math.max(
      0,
      targetUnits -
        destForecast.usableInventory -
        destForecast.confirmedIncomingUnits -
        alreadyInbound
    );

    if (remainingDeficit <= 0) continue;

    // Evaluate every potential donor facility for this medicine
    interface ScoredDonor {
      donorFacility: FacilityContext;
      donorForecast: FacilityMedicineForecastContext;
      route: RouteInfo;
      totalEtaMinutes: number;
      donorReserveUnits: number;
      eligibleSurplusTotal: number;
      expiryReductionUnits: number;
      allocations: BatchAllocationPlan[];
      score: number;
    }

    const candidates: ScoredDonor[] = [];

    for (const donorFacility of input.facilities) {
      if (donorFacility.facilityId === destFacility.facilityId) {
        continue;
      }

      const donorKey = `${donorFacility.facilityId}:${medicine.medicineId}`;
      const donorForecast = forecastMap.get(donorKey);
      const donorBatches = batchesByFacilityMedicine.get(donorKey) ?? [];
      if (!donorForecast || donorBatches.length === 0) {
        continue;
      }

      // Check storage & cold-chain compatibility at destination
      if (
        medicine.storageRequirement !== "ambient" &&
        !destFacility.hasColdChain
      ) {
        rejectedCandidates.push({
          sourceFacilityId: donorFacility.facilityId,
          sourceFacilityCode: donorFacility.code,
          destinationFacilityId: destFacility.facilityId,
          destinationFacilityCode: destFacility.code,
          medicineId: medicine.medicineId,
          medicineSku: medicine.sku,
          reasonCode: "STORAGE_INCOMPATIBLE",
          reasonMessage: `Destination ${destFacility.code} lacks cold-chain storage required for ${medicine.sku} (${medicine.storageRequirement}).`,
        });
        continue;
      }

      // Compute donor usable inventory net of existing soft allocations
      let donorUsableNetSoft = 0;
      for (const b of donorBatches) {
        const batchUsable = computeUsableQuantity(
          b.onHandQuantity,
          b.reservedQuantity
        );
        const soft = softAllocatedByBatch.get(b.batchId) ?? 0;
        donorUsableNetSoft += Math.max(0, batchUsable - soft);
      }

      const donorReserveUnits = Math.max(
        donorForecast.safetyStockUnits,
        Math.ceil(donorForecast.forecastDailyDemand * DONOR_MIN_RESERVE_DAYS)
      );
      const donorSurplusCapacity = Math.max(
        0,
        donorUsableNetSoft - donorReserveUnits
      );

      if (donorSurplusCapacity <= 0) {
        rejectedCandidates.push({
          sourceFacilityId: donorFacility.facilityId,
          sourceFacilityCode: donorFacility.code,
          destinationFacilityId: destFacility.facilityId,
          destinationFacilityCode: destFacility.code,
          medicineId: medicine.medicineId,
          medicineSku: medicine.sku,
          reasonCode: "INSUFFICIENT_DONOR_RESERVE",
          reasonMessage: `Donor ${donorFacility.code} usable stock (${donorUsableNetSoft}) does not exceed minimum safety reserve (${donorReserveUnits} units).`,
        });
        continue;
      }

      const route = routeMap.get(
        `${donorFacility.facilityId}:${destFacility.facilityId}`
      );
      if (!route) {
        rejectedCandidates.push({
          sourceFacilityId: donorFacility.facilityId,
          sourceFacilityCode: donorFacility.code,
          destinationFacilityId: destFacility.facilityId,
          destinationFacilityCode: destFacility.code,
          medicineId: medicine.medicineId,
          medicineSku: medicine.sku,
          reasonCode: "ROUTE_UNAVAILABLE",
          reasonMessage: `No route estimate exists from ${donorFacility.code} to ${destFacility.code}.`,
        });
        continue;
      }

      const totalEtaMinutes =
        route.estimatedDurationMinutes + TRANSIT_HANDLING_BUFFER_MINUTES;
      const totalEtaDays = totalEtaMinutes / 1440;

      if (
        destForecast.daysOfCoverage !== null &&
        totalEtaDays >= destForecast.daysOfCoverage
      ) {
        rejectedCandidates.push({
          sourceFacilityId: donorFacility.facilityId,
          sourceFacilityCode: donorFacility.code,
          destinationFacilityId: destFacility.facilityId,
          destinationFacilityCode: destFacility.code,
          medicineId: medicine.medicineId,
          medicineSku: medicine.sku,
          reasonCode: "ETA_AFTER_STOCKOUT",
          reasonMessage: `Route ETA (${totalEtaDays.toFixed(2)} days incl. handling buffer) reaches or exceeds ${destFacility.code} stockout deadline (${destForecast.daysOfCoverage.toFixed(2)} days).`,
        });
        continue;
      }

      // Check batch-level compatibility, transit expiry, and destination consumption before expiry (FEFO)
      let donorSurplusLeft = donorSurplusCapacity;
      let targetTransferLeft = Math.min(remainingDeficit, donorSurplusCapacity);
      const batchAllocations: BatchAllocationPlan[] = [];
      let expiryReductionUnits = 0;
      let batchFailureReason: RejectedCandidateReason | null = null;

      for (const batch of donorBatches) {
        if (targetTransferLeft <= 0 || donorSurplusLeft <= 0) break;

        if (
          batch.medicineId !== medicine.medicineId ||
          batch.strength !== medicine.strength ||
          batch.formulation !== medicine.formulation
        ) {
          batchFailureReason = {
            sourceFacilityId: donorFacility.facilityId,
            sourceFacilityCode: donorFacility.code,
            destinationFacilityId: destFacility.facilityId,
            destinationFacilityCode: destFacility.code,
            medicineId: medicine.medicineId,
            medicineSku: medicine.sku,
            reasonCode: "INCOMPATIBLE_MEDICINE",
            reasonMessage: `Batch ${batch.batchNumber} strength/formulation (${batch.strength} ${batch.formulation}) mismatches ${medicine.sku}.`,
          };
          continue;
        }

        if (batch.storageRequirement !== medicine.storageRequirement) {
          batchFailureReason = {
            sourceFacilityId: donorFacility.facilityId,
            sourceFacilityCode: donorFacility.code,
            destinationFacilityId: destFacility.facilityId,
            destinationFacilityCode: destFacility.code,
            medicineId: medicine.medicineId,
            medicineSku: medicine.sku,
            reasonCode: "STORAGE_INCOMPATIBLE",
            reasonMessage: `Batch ${batch.batchNumber} storage (${batch.storageRequirement}) mismatches medicine requirement (${medicine.storageRequirement}).`,
          };
          continue;
        }

        const batchUsable = computeUsableQuantity(
          batch.onHandQuantity,
          batch.reservedQuantity
        );
        const soft = softAllocatedByBatch.get(batch.batchId) ?? 0;
        const availableInBatch = Math.max(0, batchUsable - soft);
        if (availableInBatch <= 0) continue;

        const daysToExpiry = diffDaysIso(input.referenceDate, batch.expiryDate);
        const transitDaysCeil = Math.ceil(totalEtaDays);
        const remainingShelfLifeAtArrival = daysToExpiry - transitDaysCeil;

        if (remainingShelfLifeAtArrival <= 1) {
          batchFailureReason = {
            sourceFacilityId: donorFacility.facilityId,
            sourceFacilityCode: donorFacility.code,
            destinationFacilityId: destFacility.facilityId,
            destinationFacilityCode: destFacility.code,
            medicineId: medicine.medicineId,
            medicineSku: medicine.sku,
            reasonCode: "EXPIRED_IN_TRANSIT",
            reasonMessage: `Batch ${batch.batchNumber} expires in ${daysToExpiry} days, leaving <= 1 day shelf life after ${transitDaysCeil}-day transit.`,
          };
          continue;
        }

        // Destination must be able to consume this batch before expiry
        const maxDestConsumable = Math.floor(
          remainingShelfLifeAtArrival * destForecast.forecastDailyDemand
        );
        if (maxDestConsumable <= 0) {
          batchFailureReason = {
            sourceFacilityId: donorFacility.facilityId,
            sourceFacilityCode: donorFacility.code,
            destinationFacilityId: destFacility.facilityId,
            destinationFacilityCode: destFacility.code,
            medicineId: medicine.medicineId,
            medicineSku: medicine.sku,
            reasonCode: "UNCONSUMABLE_BEFORE_EXPIRY",
            reasonMessage: `Destination ${destFacility.code} (${destForecast.forecastDailyDemand.toFixed(2)}/day) cannot consume batch ${batch.batchNumber} within ${remainingShelfLifeAtArrival} remaining shelf-life days.`,
          };
          continue;
        }

        const take = Math.min(
          availableInBatch,
          donorSurplusLeft,
          targetTransferLeft,
          maxDestConsumable
        );

        if (take > 0) {
          batchAllocations.push({
            batchId: batch.batchId,
            batchNumber: batch.batchNumber,
            medicineId: batch.medicineId,
            strength: batch.strength,
            formulation: batch.formulation,
            storageRequirement: batch.storageRequirement,
            batchExpiryDate: batch.expiryDate,
            allocatedQuantity: take,
          });
          donorSurplusLeft -= take;
          targetTransferLeft -= take;

          const expInfo = expiryMap.get(batch.batchId);
          if (expInfo && expInfo.expectedUnconsumedUnits > 0) {
            expiryReductionUnits += Math.min(
              take,
              expInfo.expectedUnconsumedUnits
            );
          }
        }
      }

      const totalAllocated = batchAllocations.reduce(
        (acc, a) => acc + a.allocatedQuantity,
        0
      );

      if (totalAllocated <= 0) {
        rejectedCandidates.push(
          batchFailureReason ?? {
            sourceFacilityId: donorFacility.facilityId,
            sourceFacilityCode: donorFacility.code,
            destinationFacilityId: destFacility.facilityId,
            destinationFacilityCode: destFacility.code,
            medicineId: medicine.medicineId,
            medicineSku: medicine.sku,
            reasonCode: "ZERO_ELIGIBLE_QUANTITY",
            reasonMessage: `No eligible FEFO batch units available from ${donorFacility.code} for ${medicine.sku}.`,
          }
        );
        continue;
      }

      const etaHours = totalEtaMinutes / 60;
      const priorityScore =
        Math.round(
          (riskUrgencyWeight(destForecast.riskLevel) +
            totalAllocated * 1.5 +
            expiryReductionUnits * 2.0 -
            etaHours * 0.8) *
            10000
        ) / 10000;

      candidates.push({
        donorFacility,
        donorForecast,
        route,
        totalEtaMinutes,
        donorReserveUnits,
        eligibleSurplusTotal: totalAllocated,
        expiryReductionUnits,
        allocations: batchAllocations,
        score: priorityScore,
      });
    }

    // Rank candidates deterministically by highest priorityScore, then shorter ETA, then facilityId
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.totalEtaMinutes !== b.totalEtaMinutes) {
        return a.totalEtaMinutes - b.totalEtaMinutes;
      }
      return a.donorFacility.facilityId - b.donorFacility.facilityId;
    });

    for (const chosen of candidates) {
      if (remainingDeficit <= 0) break;

      // Re-cap allocations if remainingDeficit shrunk from earlier donor
      const cappedAllocations: BatchAllocationPlan[] = [];
      let qtyToUse = 0;
      for (const alloc of chosen.allocations) {
        if (qtyToUse >= remainingDeficit) break;
        const take = Math.min(
          alloc.allocatedQuantity,
          remainingDeficit - qtyToUse
        );
        if (take > 0) {
          cappedAllocations.push({ ...alloc, allocatedQuantity: take });
          qtyToUse += take;
          softAllocatedByBatch.set(
            alloc.batchId,
            (softAllocatedByBatch.get(alloc.batchId) ?? 0) + take
          );
        }
      }

      if (qtyToUse <= 0) continue;

      remainingDeficit -= qtyToUse;
      pendingInboundByKey.set(
        destKey,
        (pendingInboundByKey.get(destKey) ?? 0) + qtyToUse
      );

      // Compute remaining donor usable stock and new destination coverage
      const donorBatches =
        batchesByFacilityMedicine.get(
          `${chosen.donorFacility.facilityId}:${medicine.medicineId}`
        ) ?? [];
      let donorRemaining = 0;
      for (const b of donorBatches) {
        const u = computeUsableQuantity(b.onHandQuantity, b.reservedQuantity);
        const s = softAllocatedByBatch.get(b.batchId) ?? 0;
        donorRemaining += Math.max(0, u - s);
      }

      const destNewTotal =
        destForecast.usableInventory +
        (pendingInboundByKey.get(destKey) ?? 0);
      const destCoverageAfter =
        Math.round((destNewTotal / destForecast.forecastDailyDemand) * 100) /
        100;

      const proposalCode = `XFER-${medicine.sku}-${chosen.donorFacility.code}-${destFacility.code}-${String(sequence++).padStart(3, "0")}`;

      proposals.push({
        proposalCode,
        sourceFacilityId: chosen.donorFacility.facilityId,
        destinationFacilityId: destFacility.facilityId,
        medicineId: medicine.medicineId,
        proposedQuantity: qtyToUse,
        estimatedEtaMinutes: chosen.totalEtaMinutes,
        destinationRiskBefore: destForecast.riskLevel,
        sourceRemainingInventory: donorRemaining,
        destinationCoverageAfterDays: destCoverageAfter,
        expiryRiskReductionUnits: Math.min(
          qtyToUse,
          chosen.expiryReductionUnits
        ),
        priorityScore: chosen.score,
        allocations: cappedAllocations,
        explanation: `Transfer ${qtyToUse} units of ${medicine.sku} from ${chosen.donorFacility.name} (${chosen.donorFacility.code}) to ${destFacility.name} (${destFacility.code}) via FEFO batches [${cappedAllocations.map((a) => `${a.batchNumber}:${a.allocatedQuantity}`).join(", ")}]. Donor retains ${donorRemaining} usable units (>= ${chosen.donorReserveUnits} safety reserve); destination coverage improves from ${destForecast.daysOfCoverage?.toFixed(1) ?? "N/A"}d to ${destCoverageAfter.toFixed(1)}d.${chosen.expiryReductionUnits > 0 ? ` Mitigates ${Math.min(qtyToUse, chosen.expiryReductionUnits)} expiring units.` : ""}`,
      });
    }
  }

  return {
    proposals,
    rejectedCandidates,
    algorithmNote:
      "Deterministic greedy FEFO-aware matching heuristic (prioritizing urgency, expiry mitigation, donor reserve safety, and route ETA). Not a global MILP optimum; replaceable behind engine interface.",
  };
}
