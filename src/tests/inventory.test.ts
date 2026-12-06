import { describe, expect, it } from "vitest";
import {
  computeInventoryPosition,
  computeUsableQuantity,
  verifyBatchPreservation,
} from "@/lib/inventory";

describe("Inventory quantity invariants & batch preservation", () => {
  it("computes usable quantity as onHand minus reserved", () => {
    expect(computeUsableQuantity(100, 20)).toBe(80);
    expect(computeUsableQuantity(5, 0)).toBe(5);
    expect(computeUsableQuantity(0, 0)).toBe(0);
  });

  it("rejects negative quantities and reserved exceeding onHand", () => {
    expect(() => computeUsableQuantity(-1, 0)).toThrow();
    expect(() => computeUsableQuantity(10, -2)).toThrow();
    expect(() => computeUsableQuantity(10, 11)).toThrow(
      "usable quantity cannot become negative"
    );
  });

  it("computes total projected supply including confirmed incoming stock", () => {
    const pos = computeInventoryPosition({
      onHandQuantity: 50,
      reservedQuantity: 10,
      confirmedIncomingQuantity: 25,
    });
    expect(pos.usableQuantity).toBe(40);
    expect(pos.totalProjectedSupply).toBe(65);
  });

  it("validates batch identity, strength, formulation, expiry, and storage preservation", () => {
    const source = {
      medicineId: 1,
      strength: "500mg",
      formulation: "tablet",
      expiryDate: "2027-08-15",
      storageRequirement: "ambient",
    };

    expect(verifyBatchPreservation(source, { ...source }).valid).toBe(true);

    const mismatched = verifyBatchPreservation(source, {
      ...source,
      storageRequirement: "refrigerated_2_8c",
      expiryDate: "2028-01-01",
    });
    expect(mismatched.valid).toBe(false);
    expect(mismatched.mismatchReasons).toHaveLength(2);
  });
});
