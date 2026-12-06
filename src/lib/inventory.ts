export interface InventoryQuantities {
  onHandQuantity: number;
  reservedQuantity: number;
  confirmedIncomingQuantity: number;
}

export interface InventoryPosition extends InventoryQuantities {
  usableQuantity: number;
  totalProjectedSupply: number;
}

export interface BatchIntegrityAttributes {
  medicineId: number;
  strength: string;
  formulation: string;
  expiryDate: string;
  storageRequirement: string;
}

/**
 * Computes usable inventory deterministically.
 * Usable quantity is strictly onHandQuantity - reservedQuantity and can never be negative.
 */
export function computeUsableQuantity(
  onHandQuantity: number,
  reservedQuantity: number
): number {
  if (!Number.isInteger(onHandQuantity) || onHandQuantity < 0) {
    throw new Error("onHandQuantity must be a non-negative integer.");
  }
  if (!Number.isInteger(reservedQuantity) || reservedQuantity < 0) {
    throw new Error("reservedQuantity must be a non-negative integer.");
  }
  if (reservedQuantity > onHandQuantity) {
    throw new Error(
      "reservedQuantity cannot exceed onHandQuantity (usable quantity cannot become negative)."
    );
  }
  return Math.max(0, onHandQuantity - reservedQuantity);
}

export function computeInventoryPosition(
  quantities: InventoryQuantities
): InventoryPosition {
  if (
    !Number.isInteger(quantities.confirmedIncomingQuantity) ||
    quantities.confirmedIncomingQuantity < 0
  ) {
    throw new Error("confirmedIncomingQuantity must be a non-negative integer.");
  }

  const usableQuantity = computeUsableQuantity(
    quantities.onHandQuantity,
    quantities.reservedQuantity
  );

  return {
    onHandQuantity: quantities.onHandQuantity,
    reservedQuantity: quantities.reservedQuantity,
    confirmedIncomingQuantity: quantities.confirmedIncomingQuantity,
    usableQuantity,
    totalProjectedSupply: usableQuantity + quantities.confirmedIncomingQuantity,
  };
}

/**
 * Verifies that a transferred batch preserves exact medicine identity,
 * strength, formulation, expiry date, and storage requirements.
 */
export function verifyBatchPreservation(
  source: BatchIntegrityAttributes,
  transferred: BatchIntegrityAttributes
): { valid: boolean; mismatchReasons: string[] } {
  const mismatchReasons: string[] = [];

  if (source.medicineId !== transferred.medicineId) {
    mismatchReasons.push("Medicine identity mismatch");
  }
  if (source.strength !== transferred.strength) {
    mismatchReasons.push("Medicine strength mismatch");
  }
  if (source.formulation !== transferred.formulation) {
    mismatchReasons.push("Medicine formulation mismatch");
  }
  if (source.expiryDate !== transferred.expiryDate) {
    mismatchReasons.push("Batch expiry date mismatch");
  }
  if (source.storageRequirement !== transferred.storageRequirement) {
    mismatchReasons.push("Storage requirement mismatch");
  }

  return {
    valid: mismatchReasons.length === 0,
    mismatchReasons,
  };
}
