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

function riskUrgencyWeight(
  risk: FacilityMedicineForecastContext["riskLevel"]
): number {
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

function buildRejection(
  donorFacility: FacilityContext,
  destFacility: FacilityContext,
  medicine: MedicineContext,
  reasonCode: RejectedCandidateReason["reasonCode"],
  reasonMessage: string
): RejectedCandidateReason {
  return {
    sourceFacilityId: donorFacility.facilityId,
    sourceFacilityCode: donorFacility.code,
    destinationFacilityId: destFacility.facilityId,
    destinationFacilityCode: destFacility.code,
    medicineId: medicine.medicineId,
    medicineSku: medicine.sku,
    reasonCode,
    reasonMessage,
  };
}

function groupBatchesFefo(
  batches: BatchRecordInput[]
): Map<string, BatchRecordInput[]> {
  const grouped = new Map<string, BatchRecordInput[]>();
  for (const batch of batches) {
    const key = `${batch.facilityId}:${batch.medicineId}`;
    const arr = grouped.get(key) ?? [];
    arr.push(batch);
    grouped.set(key, arr);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => {
      const cmp = a.expiryDate.localeCompare(b.expiryDate);
      return cmp !== 0 ? cmp : a.batchId - b.batchId;
    });
  }
  return grouped;
}

function computeNetDonorUsable(
  batches: BatchRecordInput[],
  softAllocatedByBatch: Map<number, number>
): number {
  let usable = 0;
  for (const b of batches) {
    const batchUsable = computeUsableQuantity(
      b.onHandQuantity,
      b.reservedQuantity
    );
    const soft = softAllocatedByBatch.get(b.batchId) ?? 0;
    usable += Math.max(0, batchUsable - soft);
  }
  return usable;
}

function selectShortageDestinations(
  forecasts: FacilityMedicineForecastContext[]
): FacilityMedicineForecastContext[] {
  return forecasts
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
}

function validateBatchCandidate(params: {
  batch: BatchRecordInput;
  donorFacility: FacilityContext;
  destFacility: FacilityContext;
  medicine: MedicineContext;
  destForecast: FacilityMedicineForecastContext;
  referenceDate: string;
  transitDaysCeil: number;
  softAllocatedByBatch: Map<number, number>;
}): {
  availableInBatch: number;
  maxDestConsumable: number;
  failureReason: RejectedCandidateReason | null;
} {
  const { batch, donorFacility, destFacility, medicine, destForecast } = params;

  if (
    batch.medicineId !== medicine.medicineId ||
    batch.strength !== medicine.strength ||
    batch.formulation !== medicine.formulation
  ) {
    return {
      availableInBatch: 0,
      maxDestConsumable: 0,
      failureReason: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "INCOMPATIBLE_MEDICINE",
        `Batch ${batch.batchNumber} strength/formulation (${batch.strength} ${batch.formulation}) mismatches ${medicine.sku}.`
      ),
    };
  }

  if (batch.storageRequirement !== medicine.storageRequirement) {
    return {
      availableInBatch: 0,
      maxDestConsumable: 0,
      failureReason: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "STORAGE_INCOMPATIBLE",
        `Batch ${batch.batchNumber} storage (${batch.storageRequirement}) mismatches medicine requirement (${medicine.storageRequirement}).`
      ),
    };
  }

  const batchUsable = computeUsableQuantity(
    batch.onHandQuantity,
    batch.reservedQuantity
  );
  const soft = params.softAllocatedByBatch.get(batch.batchId) ?? 0;
  const availableInBatch = Math.max(0, batchUsable - soft);
  if (availableInBatch <= 0) {
    return { availableInBatch: 0, maxDestConsumable: 0, failureReason: null };
  }

  const daysToExpiry = diffDaysIso(params.referenceDate, batch.expiryDate);
  const remainingShelfLifeAtArrival = daysToExpiry - params.transitDaysCeil;
  if (remainingShelfLifeAtArrival <= 1) {
    return {
      availableInBatch: 0,
      maxDestConsumable: 0,
      failureReason: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "EXPIRED_IN_TRANSIT",
        `Batch ${batch.batchNumber} expires in ${daysToExpiry} days, leaving <= 1 day shelf life after ${params.transitDaysCeil}-day transit.`
      ),
    };
  }

  const maxDestConsumable = Math.floor(
    remainingShelfLifeAtArrival * destForecast.forecastDailyDemand
  );
  if (maxDestConsumable <= 0) {
    return {
      availableInBatch: 0,
      maxDestConsumable: 0,
      failureReason: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "UNCONSUMABLE_BEFORE_EXPIRY",
        `Destination ${destFacility.code} (${destForecast.forecastDailyDemand.toFixed(2)}/day) cannot consume batch ${batch.batchNumber} within ${remainingShelfLifeAtArrival} remaining shelf-life days.`
      ),
    };
  }

  return { availableInBatch, maxDestConsumable, failureReason: null };
}

function allocateDonorBatchesForNeed(params: {
  referenceDate: string;
  donorFacility: FacilityContext;
  destFacility: FacilityContext;
  medicine: MedicineContext;
  destForecast: FacilityMedicineForecastContext;
  donorBatches: BatchRecordInput[];
  donorSurplusCapacity: number;
  remainingDeficit: number;
  totalEtaDays: number;
  softAllocatedByBatch: Map<number, number>;
  expiryMap: Map<number, FefoExpiryPrediction>;
}): {
  allocations: BatchAllocationPlan[];
  expiryReductionUnits: number;
  failureReason: RejectedCandidateReason | null;
} {
  let donorSurplusLeft = params.donorSurplusCapacity;
  let targetTransferLeft = Math.min(
    params.remainingDeficit,
    params.donorSurplusCapacity
  );
  const allocations: BatchAllocationPlan[] = [];
  let expiryReductionUnits = 0;
  let failureReason: RejectedCandidateReason | null = null;
  const transitDaysCeil = Math.ceil(params.totalEtaDays);

  for (const batch of params.donorBatches) {
    if (targetTransferLeft <= 0 || donorSurplusLeft <= 0) break;

    const check = validateBatchCandidate({
      batch,
      donorFacility: params.donorFacility,
      destFacility: params.destFacility,
      medicine: params.medicine,
      destForecast: params.destForecast,
      referenceDate: params.referenceDate,
      transitDaysCeil,
      softAllocatedByBatch: params.softAllocatedByBatch,
    });
    if (check.failureReason) {
      failureReason = check.failureReason;
      continue;
    }
    if (check.availableInBatch <= 0) continue;

    const take = Math.min(
      check.availableInBatch,
      donorSurplusLeft,
      targetTransferLeft,
      check.maxDestConsumable
    );
    if (take > 0) {
      allocations.push({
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

      const expInfo = params.expiryMap.get(batch.batchId);
      if (expInfo && expInfo.expectedUnconsumedUnits > 0) {
        expiryReductionUnits += Math.min(take, expInfo.expectedUnconsumedUnits);
      }
    }
  }

  return { allocations, expiryReductionUnits, failureReason };
}

function evaluateDonorForDestination(params: {
  referenceDate: string;
  donorFacility: FacilityContext;
  destFacility: FacilityContext;
  medicine: MedicineContext;
  destForecast: FacilityMedicineForecastContext;
  donorForecast: FacilityMedicineForecastContext;
  donorBatches: BatchRecordInput[];
  route: RouteInfo | undefined;
  remainingDeficit: number;
  softAllocatedByBatch: Map<number, number>;
  expiryMap: Map<number, FefoExpiryPrediction>;
}): { candidate?: ScoredDonor; rejection?: RejectedCandidateReason } {
  const {
    donorFacility,
    destFacility,
    medicine,
    destForecast,
    donorForecast,
    donorBatches,
    route,
  } = params;

  if (medicine.storageRequirement !== "ambient" && !destFacility.hasColdChain) {
    return {
      rejection: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "STORAGE_INCOMPATIBLE",
        `Destination ${destFacility.code} lacks cold-chain storage required for ${medicine.sku} (${medicine.storageRequirement}).`
      ),
    };
  }

  const donorUsableNetSoft = computeNetDonorUsable(
    donorBatches,
    params.softAllocatedByBatch
  );
  const donorReserveUnits = Math.max(
    donorForecast.safetyStockUnits,
    Math.ceil(donorForecast.forecastDailyDemand * DONOR_MIN_RESERVE_DAYS)
  );
  const donorSurplusCapacity = Math.max(
    0,
    donorUsableNetSoft - donorReserveUnits
  );

  if (donorSurplusCapacity <= 0) {
    return {
      rejection: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "INSUFFICIENT_DONOR_RESERVE",
        `Donor ${donorFacility.code} usable stock (${donorUsableNetSoft}) does not exceed minimum safety reserve (${donorReserveUnits} units).`
      ),
    };
  }

  if (!route) {
    return {
      rejection: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "ROUTE_UNAVAILABLE",
        `No route estimate exists from ${donorFacility.code} to ${destFacility.code}.`
      ),
    };
  }

  const totalEtaMinutes =
    route.estimatedDurationMinutes + TRANSIT_HANDLING_BUFFER_MINUTES;
  const totalEtaDays = totalEtaMinutes / 1440;

  if (
    destForecast.daysOfCoverage !== null &&
    totalEtaDays >= destForecast.daysOfCoverage
  ) {
    return {
      rejection: buildRejection(
        donorFacility,
        destFacility,
        medicine,
        "ETA_AFTER_STOCKOUT",
        `Route ETA (${totalEtaDays.toFixed(2)} days incl. handling buffer) reaches or exceeds ${destFacility.code} stockout deadline (${destForecast.daysOfCoverage.toFixed(2)} days).`
      ),
    };
  }

  const batchResult = allocateDonorBatchesForNeed({
    referenceDate: params.referenceDate,
    donorFacility,
    destFacility,
    medicine,
    destForecast,
    donorBatches,
    donorSurplusCapacity,
    remainingDeficit: params.remainingDeficit,
    totalEtaDays,
    softAllocatedByBatch: params.softAllocatedByBatch,
    expiryMap: params.expiryMap,
  });

  const totalAllocated = batchResult.allocations.reduce(
    (acc, a) => acc + a.allocatedQuantity,
    0
  );

  if (totalAllocated <= 0) {
    return {
      rejection:
        batchResult.failureReason ??
        buildRejection(
          donorFacility,
          destFacility,
          medicine,
          "ZERO_ELIGIBLE_QUANTITY",
          `No eligible FEFO batch units available from ${donorFacility.code} for ${medicine.sku}.`
        ),
    };
  }

  const etaHours = totalEtaMinutes / 60;
  const score =
    Math.round(
      (riskUrgencyWeight(destForecast.riskLevel) +
        totalAllocated * 1.5 +
        batchResult.expiryReductionUnits * 2.0 -
        etaHours * 0.8) *
        10000
    ) / 10000;

  return {
    candidate: {
      donorFacility,
      donorForecast,
      route,
      totalEtaMinutes,
      donorReserveUnits,
      eligibleSurplusTotal: totalAllocated,
      expiryReductionUnits: batchResult.expiryReductionUnits,
      allocations: batchResult.allocations,
      score,
    },
  };
}

function capCandidateAllocations(
  allocations: BatchAllocationPlan[],
  remainingDeficit: number,
  softAllocatedByBatch: Map<number, number>
): { cappedAllocations: BatchAllocationPlan[]; qtyToUse: number } {
  const cappedAllocations: BatchAllocationPlan[] = [];
  let qtyToUse = 0;

  for (const alloc of allocations) {
    if (qtyToUse >= remainingDeficit) break;
    const take = Math.min(alloc.allocatedQuantity, remainingDeficit - qtyToUse);
    if (take > 0) {
      cappedAllocations.push({ ...alloc, allocatedQuantity: take });
      qtyToUse += take;
      softAllocatedByBatch.set(
        alloc.batchId,
        (softAllocatedByBatch.get(alloc.batchId) ?? 0) + take
      );
    }
  }

  return { cappedAllocations, qtyToUse };
}

function collectSortedDonorCandidates(params: {
  referenceDate: string;
  facilities: FacilityContext[];
  destFacility: FacilityContext;
  medicine: MedicineContext;
  destForecast: FacilityMedicineForecastContext;
  forecastMap: Map<string, FacilityMedicineForecastContext>;
  batchesByFacilityMedicine: Map<string, BatchRecordInput[]>;
  routeMap: Map<string, RouteInfo>;
  remainingDeficit: number;
  softAllocatedByBatch: Map<number, number>;
  expiryMap: Map<number, FefoExpiryPrediction>;
  rejectedCandidates: RejectedCandidateReason[];
}): ScoredDonor[] {
  const candidates: ScoredDonor[] = [];

  for (const donorFacility of params.facilities) {
    if (donorFacility.facilityId === params.destFacility.facilityId) continue;

    const donorKey = `${donorFacility.facilityId}:${params.medicine.medicineId}`;
    const donorForecast = params.forecastMap.get(donorKey);
    const donorBatches = params.batchesByFacilityMedicine.get(donorKey) ?? [];
    if (!donorForecast || donorBatches.length === 0) continue;

    const outcome = evaluateDonorForDestination({
      referenceDate: params.referenceDate,
      donorFacility,
      destFacility: params.destFacility,
      medicine: params.medicine,
      destForecast: params.destForecast,
      donorForecast,
      donorBatches,
      route: params.routeMap.get(
        `${donorFacility.facilityId}:${params.destFacility.facilityId}`
      ),
      remainingDeficit: params.remainingDeficit,
      softAllocatedByBatch: params.softAllocatedByBatch,
      expiryMap: params.expiryMap,
    });

    if (outcome.rejection) params.rejectedCandidates.push(outcome.rejection);
    if (outcome.candidate) candidates.push(outcome.candidate);
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.totalEtaMinutes !== b.totalEtaMinutes) {
      return a.totalEtaMinutes - b.totalEtaMinutes;
    }
    return a.donorFacility.facilityId - b.donorFacility.facilityId;
  });

  return candidates;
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
  const batchesByFacilityMedicine = groupBatchesFefo(input.batches);
  const forecastMap = new Map(
    input.forecasts.map((f) => [`${f.facilityId}:${f.medicineId}`, f])
  );
  const shortageDestinations = selectShortageDestinations(input.forecasts);

  const proposals: RedistributionProposalPlan[] = [];
  const rejectedCandidates: RejectedCandidateReason[] = [];
  let sequence = 1;

  for (const destForecast of shortageDestinations) {
    const destFacility = facilityMap.get(destForecast.facilityId);
    const medicine = medicineMap.get(destForecast.medicineId);
    if (!destFacility || !medicine) continue;

    const destKey = `${destForecast.facilityId}:${destForecast.medicineId}`;
    const alreadyInbound = pendingInboundByKey.get(destKey) ?? 0;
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

    const candidates = collectSortedDonorCandidates({
      referenceDate: input.referenceDate,
      facilities: input.facilities,
      destFacility,
      medicine,
      destForecast,
      forecastMap,
      batchesByFacilityMedicine,
      routeMap,
      remainingDeficit,
      softAllocatedByBatch,
      expiryMap,
      rejectedCandidates,
    });

    for (const chosen of candidates) {
      if (remainingDeficit <= 0) break;

      const { cappedAllocations, qtyToUse } = capCandidateAllocations(
        chosen.allocations,
        remainingDeficit,
        softAllocatedByBatch
      );
      if (qtyToUse <= 0) continue;

      remainingDeficit -= qtyToUse;
      pendingInboundByKey.set(
        destKey,
        (pendingInboundByKey.get(destKey) ?? 0) + qtyToUse
      );

      const donorBatches =
        batchesByFacilityMedicine.get(
          `${chosen.donorFacility.facilityId}:${medicine.medicineId}`
        ) ?? [];
      const donorRemaining = computeNetDonorUsable(
        donorBatches,
        softAllocatedByBatch
      );
      const destNewTotal =
        destForecast.usableInventory + (pendingInboundByKey.get(destKey) ?? 0);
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
