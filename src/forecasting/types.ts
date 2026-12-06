export type RiskLevel = "critical" | "high" | "moderate" | "low";
export type DataConfidence = "high" | "medium" | "low";

export interface DailyConsumptionPoint {
  date: string; // YYYY-MM-DD
  quantity: number;
}

export interface RiskThresholds {
  criticalMaxDays: number;
  highMaxDays: number;
  moderateMaxDays: number;
  spikeRatioThreshold: number;
}

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  criticalMaxDays: 5,
  highMaxDays: 10,
  moderateMaxDays: 21,
  spikeRatioThreshold: 1.5,
};

export interface ForecastInput {
  dailyConsumptions: DailyConsumptionPoint[];
  usableInventory: number;
  leadTimeDays: number;
  safetyDays: number;
  referenceDate: string; // YYYY-MM-DD
  thresholds?: RiskThresholds;
}

export interface ForecastExplanationFactors {
  formula: string;
  weights: { sevenDay: number; twentyEightDay: number };
  avg7dDemand: number;
  avg28dDemand: number;
  forecastDailyDemand: number;
  usableInventory: number;
  daysOfCoverage: number | null;
  reorderPoint: number;
  safetyStockUnits: number;
  demandStdDev: number;
  demandVariabilityCv: number;
  dataCompleteness: number;
  observationCount: number;
  suddenSpikeDetected: boolean;
  confidenceRationale: string;
  primaryReason: string;
  reasons: string[];
}

export interface ForecastResult {
  avg7dDemand: number;
  avg28dDemand: number;
  forecastDailyDemand: number;
  demandStdDev: number;
  demandVariabilityCv: number;
  dataCompleteness: number;
  observationCount: number;
  usableInventory: number;
  daysOfCoverage: number | null;
  projectedStockoutDate: string | null;
  reorderPoint: number;
  safetyStockUnits: number;
  riskLevel: RiskLevel;
  dataConfidence: DataConfidence;
  suddenSpikeDetected: boolean;
  explanationFactors: ForecastExplanationFactors;
}

export interface InventoryProjectionPoint {
  day: number;
  date: string;
  projectedInventory: number;
  reorderPoint: number;
  safetyStockUnits: number;
}

export interface HoldoutEvaluationResult {
  mae: number;
  rmse: number;
  mapePercent: number | null;
  bias: number;
  sampleCount: number;
  methodologyNote: string;
}

export interface ForecastStrategy {
  readonly name: string;
  computeDailyForecast(avg7d: number, avg28d: number): number;
}
