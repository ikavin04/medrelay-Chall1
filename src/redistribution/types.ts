import { type RiskLevel } from "@/forecasting/types";

export interface BatchRecordInput {
  batchId: number;
  batchNumber: string;
  facilityId: number;
  medicineId: number;
  strength: string;
  formulation: string;
  storageRequirement: "ambient" | "refrigerated_2_8c" | "frozen_neg20c";
  onHandQuantity: number;
  reservedQuantity: number;
  confirmedIncomingQuantity: number;
  expiryDate: string; // YYYY-MM-DD
}

export interface FefoExpiryPrediction {
  batchId: number;
  batchNumber: string;
  facilityId: number;
  medicineId: number;
  usableQuantity: number;
  daysToExpiry: number;
  expectedConsumptionBeforeExpiry: number;
  expectedUnconsumedUnits: number;
  potentialWastageValue: number;
  currencyCode: string;
  redistributionEligibleUnits: number;
  riskWindow: "7d" | "30d" | "safe";
}

export interface FacilityContext {
  facilityId: number;
  code: string;
  name: string;
  hasColdChain: boolean;
  storageCapacityUnits: number;
}

export interface MedicineContext {
  medicineId: number;
  sku: string;
  name: string;
  strength: string;
  formulation: string;
  storageRequirement: "ambient" | "refrigerated_2_8c" | "frozen_neg20c";
  unitCost: number;
  safetyDays: number;
}

export interface FacilityMedicineForecastContext {
  facilityId: number;
  medicineId: number;
  forecastDailyDemand: number;
  usableInventory: number;
  confirmedIncomingUnits: number;
  daysOfCoverage: number | null;
  reorderPoint: number;
  safetyStockUnits: number;
  riskLevel: RiskLevel;
  leadTimeDays: number;
}

export interface RouteInfo {
  originFacilityId: number;
  destinationFacilityId: number;
  distanceKm: number;
  estimatedDurationMinutes: number;
  source: "google_routes_api" | "simulated_fallback";
}

export interface BatchAllocationPlan {
  batchId: number;
  batchNumber: string;
  medicineId: number;
  strength: string;
  formulation: string;
  storageRequirement: "ambient" | "refrigerated_2_8c" | "frozen_neg20c";
  batchExpiryDate: string;
  allocatedQuantity: number;
}

export interface RejectedCandidateReason {
  sourceFacilityId: number;
  sourceFacilityCode: string;
  destinationFacilityId: number;
  destinationFacilityCode: string;
  medicineId: number;
  medicineSku: string;
  reasonCode:
    | "SAME_FACILITY"
    | "INCOMPATIBLE_MEDICINE"
    | "STORAGE_INCOMPATIBLE"
    | "INSUFFICIENT_DONOR_RESERVE"
    | "ROUTE_UNAVAILABLE"
    | "ETA_AFTER_STOCKOUT"
    | "EXPIRED_IN_TRANSIT"
    | "UNCONSUMABLE_BEFORE_EXPIRY"
    | "ZERO_ELIGIBLE_QUANTITY";
  reasonMessage: string;
}

export interface RedistributionProposalPlan {
  proposalCode: string;
  sourceFacilityId: number;
  destinationFacilityId: number;
  medicineId: number;
  proposedQuantity: number;
  estimatedEtaMinutes: number;
  destinationRiskBefore: RiskLevel;
  sourceRemainingInventory: number;
  destinationCoverageAfterDays: number;
  expiryRiskReductionUnits: number;
  priorityScore: number;
  allocations: BatchAllocationPlan[];
  explanation: string;
}

export interface RedistributionEngineOutput {
  proposals: RedistributionProposalPlan[];
  rejectedCandidates: RejectedCandidateReason[];
  algorithmNote: string;
}
