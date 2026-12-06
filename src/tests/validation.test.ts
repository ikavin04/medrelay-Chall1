import { describe, expect, it } from "vitest";
import {
  dashboardFilterSchema,
  inventoryBatchInputSchema,
  loginInputSchema,
  transferDecisionInputSchema,
} from "@/validation/schemas";

describe("Zod validation schemas", () => {
  it("accepts valid inventory batch quantities where reserved <= onHand", () => {
    const parsed = inventoryBatchInputSchema.safeParse({
      batchNumber: "BATCH-X-001",
      facilityId: 1,
      medicineId: 1,
      onHandQuantity: 100,
      reservedQuantity: 25,
      confirmedIncomingQuantity: 40,
      expiryDate: "2027-06-30",
      storageRequirement: "refrigerated_2_8c",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects negative quantities and reservedQuantity exceeding onHandQuantity", () => {
    const negative = inventoryBatchInputSchema.safeParse({
      batchNumber: "BATCH-X-002",
      facilityId: 1,
      medicineId: 1,
      onHandQuantity: -5,
      reservedQuantity: 0,
      expiryDate: "2027-06-30",
      storageRequirement: "ambient",
    });
    expect(negative.success).toBe(false);

    const overReserved = inventoryBatchInputSchema.safeParse({
      batchNumber: "BATCH-X-003",
      facilityId: 1,
      medicineId: 1,
      onHandQuantity: 10,
      reservedQuantity: 15,
      expiryDate: "2027-06-30",
      storageRequirement: "ambient",
    });
    expect(overReserved.success).toBe(false);
    if (!overReserved.success) {
      expect(overReserved.error.issues[0]?.message).toContain(
        "reservedQuantity cannot exceed onHandQuantity"
      );
    }
  });

  it("enforces modifiedQuantity when decision action is modify", () => {
    const missingQty = transferDecisionInputSchema.safeParse({
      action: "modify",
      reason: "Adjusting based on transport capacity.",
    });
    expect(missingQty.success).toBe(false);

    const validModify = transferDecisionInputSchema.safeParse({
      action: "modify",
      modifiedQuantity: 35,
      reason: "Adjusted to preserve cold-chain box capacity.",
    });
    expect(validModify.success).toBe(true);
  });

  it("validates login credentials and dashboard pagination bounds", () => {
    expect(
      loginInputSchema.safeParse({
        email: "admin@medrelay.local",
        password: "short",
      }).success
    ).toBe(false);

    const filter = dashboardFilterSchema.safeParse({
      facilityId: "2",
      severity: "critical",
      page: "1",
      pageSize: "25",
    });
    expect(filter.success).toBe(true);

    const excessivePage = dashboardFilterSchema.safeParse({
      pageSize: "500",
    });
    expect(excessivePage.success).toBe(false);
  });
});
