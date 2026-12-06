import { describe, expect, it } from "vitest";
import { simulateFefoExpiry } from "@/redistribution/fefo-expiry";
import { generateRedistributionProposals } from "@/redistribution/matcher";
import {
  type BatchRecordInput,
  type FacilityContext,
  type FacilityMedicineForecastContext,
  type MedicineContext,
  type RouteInfo,
} from "@/redistribution/types";

const REF_DATE = "2026-12-06";

const medX: MedicineContext = {
  medicineId: 1,
  sku: "MED-X",
  name: "Medicine X (Ceftriaxone)",
  strength: "1g",
  formulation: "vial",
  storageRequirement: "refrigerated_2_8c",
  unitCost: 120,
  safetyDays: 7,
};

const facA: FacilityContext = {
  facilityId: 1,
  code: "FAC-A",
  name: "Facility A",
  hasColdChain: true,
  storageCapacityUnits: 5000,
};

const facB: FacilityContext = {
  facilityId: 2,
  code: "FAC-B",
  name: "Facility B",
  hasColdChain: true,
  storageCapacityUnits: 10000,
};

const facNoCold: FacilityContext = {
  facilityId: 3,
  code: "FAC-K",
  name: "Facility K (No Cold Chain)",
  hasColdChain: false,
  storageCapacityUnits: 1000,
};

describe("FEFO expiry simulation & redistribution matching", () => {
  it("evaluates FEFO consumption before expiry so consumed near-expiry stock is not labeled waste", () => {
    const batches: BatchRecordInput[] = [
      {
        batchId: 10,
        batchNumber: "B-EARLY",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 20,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2026-12-21", // 15 days
      },
      {
        batchId: 11,
        batchNumber: "B-LATE",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 80,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-03-06", // 90 days
      },
    ];

    // At 2 units/day over 15 days = 30 units demand -> B-EARLY (20 units) is 100% consumed locally!
    const preds = simulateFefoExpiry({
      batches,
      forecastDailyDemand: 2,
      unitCost: 120,
      currencyCode: "INR",
      referenceDate: REF_DATE,
    });

    expect(preds[0]?.batchNumber).toBe("B-EARLY");
    expect(preds[0]?.expectedConsumptionBeforeExpiry).toBe(20);
    expect(preds[0]?.expectedUnconsumedUnits).toBe(0);
    expect(preds[0]?.potentialWastageValue).toBe(0);
    expect(preds[0]?.riskWindow).toBe("30d");
  });

  it("proposes FEFO transfer from Facility B to Facility A while preserving B's safety reserve", () => {
    const batches: BatchRecordInput[] = [
      {
        batchId: 1,
        batchNumber: "BX-A-1",
        facilityId: 1,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 5,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-02-01",
      },
      {
        batchId: 2,
        batchNumber: "BX-B-EXP",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 30,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2026-12-24", // 18 days
      },
      {
        batchId: 3,
        batchNumber: "BX-B-STD",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 70,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-04-05",
      },
    ];

    const forecasts: FacilityMedicineForecastContext[] = [
      {
        facilityId: 1,
        medicineId: 1,
        forecastDailyDemand: 1.25,
        usableInventory: 5,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 4,
        reorderPoint: 15,
        safetyStockUnits: 9,
        riskLevel: "critical",
        leadTimeDays: 5,
      },
      {
        facilityId: 2,
        medicineId: 1,
        forecastDailyDemand: 1.0,
        usableInventory: 100,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 100,
        reorderPoint: 12,
        safetyStockUnits: 7,
        riskLevel: "low",
        leadTimeDays: 5,
      },
    ];

    const expiryPredictions = simulateFefoExpiry({
      batches: batches.filter((b) => b.facilityId === 2),
      forecastDailyDemand: 1.0,
      unitCost: 120,
      referenceDate: REF_DATE,
    });

    const routes: RouteInfo[] = [
      {
        originFacilityId: 2,
        destinationFacilityId: 1,
        distanceKm: 150,
        estimatedDurationMinutes: 180,
        source: "simulated_fallback",
      },
    ];

    const out = generateRedistributionProposals({
      referenceDate: REF_DATE,
      facilities: [facA, facB],
      medicines: [medX],
      batches,
      forecasts,
      expiryPredictions,
      routes,
    });

    expect(out.proposals).toHaveLength(1);
    const prop = out.proposals[0]!;
    expect(prop.sourceFacilityId).toBe(2);
    expect(prop.destinationFacilityId).toBe(1);
    expect(prop.allocations[0]?.batchNumber).toBe("BX-B-EXP");
    expect(prop.sourceRemainingInventory).toBeGreaterThanOrEqual(14);
    expect(prop.destinationCoverageAfterDays).toBeGreaterThan(10);
    expect(prop.expiryRiskReductionUnits).toBeGreaterThan(0);
  });

  it("rejects candidates violating storage cold-chain, ETA deadline, transit expiry, and donor reserve", () => {
    const batches: BatchRecordInput[] = [
      // Fac K needs cold chain medX, has 2 units
      {
        batchId: 100,
        batchNumber: "BX-K-1",
        facilityId: 3,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 2,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-02-01",
      },
      // Fac A needs medX in 2 days
      {
        batchId: 101,
        batchNumber: "BX-A-1",
        facilityId: 1,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 4,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-02-01",
      },
      // Fac B batch expiring in 1 day (expires in transit!)
      {
        batchId: 102,
        batchNumber: "BX-B-EXP1",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 60,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2026-12-07", // 1 day!
      },
    ];

    const forecasts: FacilityMedicineForecastContext[] = [
      {
        facilityId: 3,
        medicineId: 1,
        forecastDailyDemand: 2,
        usableInventory: 2,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 1,
        reorderPoint: 20,
        safetyStockUnits: 14,
        riskLevel: "critical",
        leadTimeDays: 5,
      },
      {
        facilityId: 1,
        medicineId: 1,
        forecastDailyDemand: 2,
        usableInventory: 4,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 2,
        reorderPoint: 20,
        safetyStockUnits: 14,
        riskLevel: "critical",
        leadTimeDays: 5,
      },
      {
        facilityId: 2,
        medicineId: 1,
        forecastDailyDemand: 1,
        usableInventory: 60,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 60,
        reorderPoint: 12,
        safetyStockUnits: 7,
        riskLevel: "low",
        leadTimeDays: 5,
      },
    ];

    const routes: RouteInfo[] = [
      {
        originFacilityId: 2,
        destinationFacilityId: 3,
        distanceKm: 100,
        estimatedDurationMinutes: 120,
        source: "simulated_fallback",
      },
      {
        originFacilityId: 2,
        destinationFacilityId: 1,
        distanceKm: 500,
        estimatedDurationMinutes: 3000, // > 2 days stockout!
        source: "simulated_fallback",
      },
    ];

    const out = generateRedistributionProposals({
      referenceDate: REF_DATE,
      facilities: [facA, facB, facNoCold],
      medicines: [medX],
      batches,
      forecasts,
      expiryPredictions: [],
      routes,
    });

    expect(out.proposals).toHaveLength(0);
    const reasonCodes = out.rejectedCandidates.map((r) => r.reasonCode);
    expect(reasonCodes).toContain("STORAGE_INCOMPATIBLE");
    expect(reasonCodes).toContain("ETA_AFTER_STOCKOUT");
  });

  it("prevents double-allocation of donor inventory when existing pending proposals exist", () => {
    const batches: BatchRecordInput[] = [
      {
        batchId: 201,
        batchNumber: "BX-A-1",
        facilityId: 1,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 4,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-02-01",
      },
      {
        batchId: 202,
        batchNumber: "BX-B-1",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 40,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-04-01",
      },
    ];

    const forecasts: FacilityMedicineForecastContext[] = [
      {
        facilityId: 1,
        medicineId: 1,
        forecastDailyDemand: 1.5,
        usableInventory: 4,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 2.67,
        reorderPoint: 18,
        safetyStockUnits: 11,
        riskLevel: "critical",
        leadTimeDays: 5,
      },
      {
        facilityId: 2,
        medicineId: 1,
        forecastDailyDemand: 1.0,
        usableInventory: 40,
        confirmedIncomingUnits: 0,
        daysOfCoverage: 40,
        reorderPoint: 12,
        safetyStockUnits: 7,
        riskLevel: "low",
        leadTimeDays: 5,
      },
    ];

    // 26 units of batch 202 are already soft-allocated to pending proposals; remaining = 14 = donor reserve -> 0 surplus!
    const softAlloc = new Map<number, number>([[202, 26]]);

    const out = generateRedistributionProposals({
      referenceDate: REF_DATE,
      facilities: [facA, facB],
      medicines: [medX],
      batches,
      forecasts,
      expiryPredictions: [],
      routes: [
        {
          originFacilityId: 2,
          destinationFacilityId: 1,
          distanceKm: 120,
          estimatedDurationMinutes: 150,
          source: "simulated_fallback",
        },
      ],
      existingPendingBatchAllocations: softAlloc,
    });

    expect(out.proposals).toHaveLength(0);
    expect(out.rejectedCandidates[0]?.reasonCode).toBe(
      "INSUFFICIENT_DONOR_RESERVE"
    );
  });

  it("rejects batches that expire during transit or cannot be consumed before expiry", () => {
    const batches: BatchRecordInput[] = [
      {
        batchId: 301,
        batchNumber: "BX-A-1",
        facilityId: 1,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 2,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2027-02-01",
      },
      {
        batchId: 302,
        batchNumber: "BX-B-EXPIRED-IN-TRANSIT",
        facilityId: 2,
        medicineId: 1,
        strength: "1g",
        formulation: "vial",
        storageRequirement: "refrigerated_2_8c",
        onHandQuantity: 50,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: "2026-12-08", // 2 days away, transit ~1 day -> 1 day left <= 1!
      },
    ];

    const out = generateRedistributionProposals({
      referenceDate: REF_DATE,
      facilities: [facA, facB],
      medicines: [medX],
      batches,
      forecasts: [
        {
          facilityId: 1,
          medicineId: 1,
          forecastDailyDemand: 0.5,
          usableInventory: 2,
          confirmedIncomingUnits: 0,
          daysOfCoverage: 4,
          reorderPoint: 8,
          safetyStockUnits: 4,
          riskLevel: "critical",
          leadTimeDays: 5,
        },
        {
          facilityId: 2,
          medicineId: 1,
          forecastDailyDemand: 1.0,
          usableInventory: 50,
          confirmedIncomingUnits: 0,
          daysOfCoverage: 50,
          reorderPoint: 12,
          safetyStockUnits: 7,
          riskLevel: "low",
          leadTimeDays: 5,
        },
      ],
      expiryPredictions: [],
      routes: [
        {
          originFacilityId: 2,
          destinationFacilityId: 1,
          distanceKm: 120,
          estimatedDurationMinutes: 180,
          source: "simulated_fallback",
        },
      ],
    });

    expect(out.proposals).toHaveLength(0);
    expect(out.rejectedCandidates[0]?.reasonCode).toBe("EXPIRED_IN_TRANSIT");
  });
});
