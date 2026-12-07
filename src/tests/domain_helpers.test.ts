import { describe, expect, it, vi } from "vitest";
import { buildAll48Medicines, createMulberry32, FACILITY_TEMPLATES } from "@/database/seed-fixtures";
import { formatCurrency } from "@/lib/currency";
import { logError, logInfo } from "@/lib/logger";
import {
  buildProcurementRecommendationRow,
  computePairProcurementInsert,
  evaluateFacilityMedicinePair,
  toBatchRecordInput,
  toFacilityMatcherInput,
  toMedicineMatcherInput,
  toRouteMatcherInput,
} from "@/services/pipeline-helpers";

describe("Domain helpers, pipeline builders, fixtures & redacting logger", () => {
  it("transforms facility, medicine, route, and batch database rows accurately", () => {
    const now = new Date();
    const batchInput = toBatchRecordInput({
      id: 7,
      batchNumber: "B-101",
      facilityId: 1,
      medicineId: 2,
      originBatchId: null,
      strength: "1g",
      formulation: "vial",
      storageRequirement: "refrigerated_2_8c",
      onHandQuantity: 25,
      reservedQuantity: 5,
      confirmedIncomingQuantity: 10,
      expiryDate: "2027-01-15",
      receivedAt: now,
      updatedAt: now,
    });
    expect(batchInput.batchId).toBe(7);
    expect(batchInput.confirmedIncomingQuantity).toBe(10);

    const fac = toFacilityMatcherInput({
      id: 1,
      code: "FAC-A",
      name: "Facility A",
      region: "Metro",
      facilityType: "Hospital",
      latitude: 19.07,
      longitude: 72.87,
      hasColdChain: true,
      storageCapacityUnits: 12000,
      contactRole: "Pharmacist",
      createdAt: now,
    });
    expect(fac.facilityId).toBe(1);

    const med = toMedicineMatcherInput({
      id: 2,
      sku: "MED-X",
      name: "Medicine X",
      genericName: "Ceftriaxone",
      strength: "1g",
      formulation: "vial",
      storageRequirement: "refrigerated_2_8c",
      unitCost: "145.00",
      currencyCode: "INR",
      isCriticalEssential: true,
      defaultSafetyDays: 7,
      createdAt: now,
    });
    expect(med.unitCost).toBe(145);

    const route = toRouteMatcherInput({
      id: 9,
      originFacilityId: 2,
      destinationFacilityId: 1,
      distanceKm: "148.50",
      estimatedDurationMinutes: 210,
      source: "simulated_fallback",
      computedAt: now,
    });
    expect(route.distanceKm).toBe(148.5);
  });

  it("evaluates facility-medicine pairs and preserves or clears draft references based on post-transfer need", () => {
    const now = new Date();
    const medicine = {
      id: 1,
      sku: "MED-X",
      name: "Medicine X",
      genericName: "Ceftriaxone",
      strength: "1g",
      formulation: "vial" as const,
      storageRequirement: "refrigerated_2_8c" as const,
      unitCost: "100.00",
      currencyCode: "INR",
      isCriticalEssential: true,
      defaultSafetyDays: 7,
      createdAt: now,
    };
    const supplier = {
      id: 10,
      code: "SUP-001",
      name: "Pharma Co",
      medicineId: 1,
      leadTimeDays: 5,
      minOrderQuantity: 20,
      packSize: 10,
      unitPrice: "100.00",
      currencyCode: "INR",
      reliabilityScore: "0.98",
      createdAt: now,
    };

    const evaluated = evaluateFacilityMedicinePair({
      facilityId: 1,
      medicine,
      supplier,
      batches: [
        {
          batchId: 50,
          batchNumber: "BX-1",
          facilityId: 1,
          medicineId: 1,
          strength: "1g",
          formulation: "vial",
          storageRequirement: "refrigerated_2_8c",
          onHandQuantity: 10,
          reservedQuantity: 2,
          confirmedIncomingQuantity: 0,
          expiryDate: "2026-12-25",
        },
      ],
      dailyConsumptions: Array.from({ length: 28 }, (_, idx) => ({
        date: `2026-11-${String((idx % 28) + 1).padStart(2, "0")}`,
        quantity: 4,
      })),
      referenceDate: "2026-12-07",
      defaultCurrencyCode: "INR",
    });

    expect(evaluated.stockoutRow.usableInventory).toBe(8);
    expect(evaluated.stockoutRow.riskLevel).toBe("critical");
    expect(evaluated.expiryRows).toHaveLength(1);

    const draftKept = computePairProcurementInsert({
      forecastContext: evaluated.forecastContext,
      medicine,
      supplier,
      pendingRedistributionInUnits: 0,
      approvedRedistributionInUnits: 0,
      existingDraftReference: "PO-DRAFT-001",
      defaultCurrencyCode: "INR",
    });
    expect(draftKept.status).toBe("draft_generated");
    expect(draftKept.draftReference).toBe("PO-DRAFT-001");

    const draftCleared = buildProcurementRecommendationRow(
      {
        facilityId: 1,
        medicineId: 1,
        supplierId: 10,
        forecastDailyDemand: 2,
        leadTimeDemand: 10,
        safetyStockUnits: 14,
        reorderPoint: 24,
        targetStockUnits: 38,
        usableInventory: 10,
        confirmedIncomingUnits: 0,
        pendingRedistributionInUnits: 40,
        approvedRedistributionInUnits: 0,
        rawDeficitWithoutTransfer: 14,
        rawDeficitAfterTransfer: 0,
        recommendedQuantityWithoutTransfer: 20,
        recommendedQuantityAfterTransfer: 0,
        estimatedCostWithoutTransfer: 2000,
        estimatedCostAfterTransfer: 0,
        estimatedSavingsWithTransfer: 2000,
        currencyCode: "INR",
        urgency: "none",
      },
      "PO-DRAFT-001"
    );
    expect(draftCleared.status).toBe("recommended");
    expect(draftCleared.draftReference).toBeNull();
  });

  it("provides 12 facilities, 48 deterministic medicine templates, currency formatting, and secret redaction", () => {
    expect(FACILITY_TEMPLATES).toHaveLength(12);
    expect(FACILITY_TEMPLATES.some((f) => !f.hasColdChain)).toBe(true);

    const meds = buildAll48Medicines();
    expect(meds).toHaveLength(48);
    expect(new Set(meds.map((m) => m.sku)).size).toBe(48);

    const rng1 = createMulberry32(42);
    const rng2 = createMulberry32(42);
    expect([rng1(), rng1()]).toEqual([rng2(), rng2()]);

    expect(formatCurrency(1250, "USD")).toContain("1,250");
    expect(formatCurrency(1250, "EUR")).toContain("1,250");

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    logInfo("audit_redaction_check", {
      password: "super-secret-value",
      safeField: "ok",
    });
    logError("audit_err_check", new Error("Failed postgresql://user:pass@host/db"));

    expect(infoSpy.mock.calls[0]?.[0]).not.toContain("super-secret-value");
    expect(infoSpy.mock.calls[0]?.[0]).toContain("[REDACTED]");
    expect(errSpy.mock.calls[0]?.[0]).not.toContain("user:pass@host");
    infoSpy.mockRestore();
    errSpy.mockRestore();
  });
});
