import {
  type DailyConsumptionPoint,
  DEFAULT_RISK_THRESHOLDS,
  type ForecastInput,
  type ForecastResult,
  type ForecastStrategy,
  type HoldoutEvaluationResult,
  type InventoryProjectionPoint,
  type RiskLevel,
} from "@/forecasting/types";

export class WeightedMovingAverageStrategy implements ForecastStrategy {
  public readonly name = "weighted_7d_28d_moving_average";
  constructor(
    public readonly sevenDayWeight = 0.6,
    public readonly twentyEightDayWeight = 0.4
  ) {
    if (Math.abs(sevenDayWeight + twentyEightDayWeight - 1) > 1e-6) {
      throw new Error("Forecast weights must sum to 1.0.");
    }
  }

  computeDailyForecast(avg7d: number, avg28d: number): number {
    return this.sevenDayWeight * avg7d + this.twentyEightDayWeight * avg28d;
  }
}

export const defaultForecastStrategy = new WeightedMovingAverageStrategy(
  0.6,
  0.4
);

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function computeMean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function computeStdDev(values: number[], mean: number): number {
  if (values.length <= 1) return 0;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function validateForecastInput(input: ForecastInput): void {
  if (!Number.isFinite(input.usableInventory) || input.usableInventory < 0) {
    throw new Error("usableInventory must be a non-negative number.");
  }
  if (!Number.isInteger(input.leadTimeDays) || input.leadTimeDays <= 0) {
    throw new Error("leadTimeDays must be a positive integer.");
  }
  if (!Number.isInteger(input.safetyDays) || input.safetyDays <= 0) {
    throw new Error("safetyDays must be a positive integer.");
  }
  for (const point of input.dailyConsumptions) {
    if (!Number.isFinite(point.quantity) || point.quantity < 0) {
      throw new Error(
        `Invalid negative consumption quantity on ${point.date}: ${point.quantity}`
      );
    }
  }
}

/**
 * Computes demand forecast, variability, deterministic confidence tier,
 * stockout coverage days, reorder point, and risk classification.
 */
export function computeStockoutForecast(
  input: ForecastInput,
  strategy: ForecastStrategy = defaultForecastStrategy
): ForecastResult {
  validateForecastInput(input);
  const thresholds = input.thresholds ?? DEFAULT_RISK_THRESHOLDS;

  const sorted = [...input.dailyConsumptions]
    .filter((p) => p.date <= input.referenceDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  const window28Start = addDaysToIsoDate(input.referenceDate, -27);
  const window7Start = addDaysToIsoDate(input.referenceDate, -6);

  const records28d = sorted.filter((p) => p.date >= window28Start);
  const records7d = sorted.filter((p) => p.date >= window7Start);

  const values28d = records28d.map((p) => p.quantity);
  const values7d = records7d.map((p) => p.quantity);

  const avg28dRaw = computeMean(values28d);
  const avg7dRaw = values7d.length > 0 ? computeMean(values7d) : avg28dRaw;

  const forecastRaw = strategy.computeDailyForecast(avg7dRaw, avg28dRaw);
  const stdDevRaw = computeStdDev(values28d, avg28dRaw);
  const cvRaw = avg28dRaw > 0 ? stdDevRaw / avg28dRaw : 0;

  const observationCount = sorted.length;
  const dataCompleteness = roundTo(Math.min(1, records28d.length / 28), 4);
  const avg7dDemand = roundTo(avg7dRaw, 4);
  const avg28dDemand = roundTo(avg28dRaw, 4);
  const forecastDailyDemand = roundTo(forecastRaw, 4);
  const demandStdDev = roundTo(stdDevRaw, 4);
  const demandVariabilityCv = roundTo(cvRaw, 4);

  const spikeRatio =
    avg28dRaw > 0
      ? avg7dRaw / avg28dRaw
      : avg7dRaw > 0
        ? thresholds.spikeRatioThreshold + 1
        : 1;
  const suddenSpikeDetected = spikeRatio >= thresholds.spikeRatioThreshold;

  const safetyStockUnits = Math.ceil(forecastDailyDemand * input.safetyDays);
  const leadTimeDemandUnits = Math.ceil(
    forecastDailyDemand * input.leadTimeDays
  );
  const reorderPoint = leadTimeDemandUnits + safetyStockUnits;

  let daysOfCoverage: number | null = null;
  let projectedStockoutDate: string | null = null;
  let riskLevel: RiskLevel = "low";
  const reasons: string[] = [];

  if (forecastDailyDemand <= 0) {
    daysOfCoverage = null;
    projectedStockoutDate = null;
    if (input.usableInventory === 0) {
      riskLevel = "moderate";
      reasons.push(
        "Usable inventory is 0 units, though 7-day and 28-day demand are currently zero."
      );
    } else {
      riskLevel = "low";
      reasons.push(
        "Forecasted daily demand is 0 units/day; no stockout date is projected."
      );
    }
  } else {
    daysOfCoverage = roundTo(input.usableInventory / forecastDailyDemand, 2);
    const daysUntilEmpty = Math.floor(daysOfCoverage);
    projectedStockoutDate = addDaysToIsoDate(
      input.referenceDate,
      daysUntilEmpty
    );

    if (daysOfCoverage <= thresholds.criticalMaxDays) {
      riskLevel = "critical";
      reasons.push(
        `Usable stock (${input.usableInventory} units) covers ${daysOfCoverage.toFixed(1)} days at ${forecastDailyDemand.toFixed(2)} units/day, below critical threshold (${thresholds.criticalMaxDays} days).`
      );
    } else if (daysOfCoverage <= thresholds.highMaxDays) {
      riskLevel = "high";
      reasons.push(
        `Usable stock covers ${daysOfCoverage.toFixed(1)} days, within high-risk threshold (${thresholds.highMaxDays} days).`
      );
    } else if (daysOfCoverage <= thresholds.moderateMaxDays) {
      riskLevel = "moderate";
      reasons.push(
        `Usable stock covers ${daysOfCoverage.toFixed(1)} days, within moderate watch threshold (${thresholds.moderateMaxDays} days).`
      );
    } else {
      riskLevel = "low";
      reasons.push(
        `Usable stock covers ${daysOfCoverage.toFixed(1)} days, above ${thresholds.moderateMaxDays}-day threshold.`
      );
    }

    if (input.usableInventory <= reorderPoint) {
      reasons.push(
        `Usable inventory (${input.usableInventory}) is at or below reorder point (${reorderPoint} units = ${leadTimeDemandUnits} lead-time + ${safetyStockUnits} safety stock).`
      );
    }
  }

  if (suddenSpikeDetected) {
    reasons.push(
      `Recent 7-day demand (${avg7dDemand.toFixed(2)}/day) surged vs 28-day baseline (${avg28dDemand.toFixed(2)}/day).`
    );
  }

  let dataConfidence: ForecastResult["dataConfidence"] = "high";
  let confidenceRationale =
    "Full 28-day window observed with low demand variability (CV <= 0.35).";

  if (records28d.length < 14 || dataCompleteness < 0.5) {
    dataConfidence = "low";
    confidenceRationale = `Insufficient recent history: only ${records28d.length}/28 daily observations available.`;
    reasons.push(confidenceRationale);
  } else if (demandVariabilityCv > 0.75) {
    dataConfidence = "low";
    confidenceRationale = `High demand volatility observed (CV=${demandVariabilityCv.toFixed(2)} > 0.75).`;
    reasons.push(confidenceRationale);
  } else if (
    records28d.length < 28 ||
    demandVariabilityCv > 0.35 ||
    suddenSpikeDetected
  ) {
    dataConfidence = "medium";
    confidenceRationale =
      records28d.length < 28
        ? `Partial 28-day history (${records28d.length}/28 days recorded).`
        : suddenSpikeDetected
          ? "Moderate confidence due to recent 7-day consumption surge."
          : `Moderate demand variability (CV=${demandVariabilityCv.toFixed(2)}).`;
  }

  return {
    avg7dDemand,
    avg28dDemand,
    forecastDailyDemand,
    demandStdDev,
    demandVariabilityCv,
    dataCompleteness,
    observationCount,
    usableInventory: input.usableInventory,
    daysOfCoverage,
    projectedStockoutDate,
    reorderPoint,
    safetyStockUnits,
    riskLevel,
    dataConfidence,
    suddenSpikeDetected,
    explanationFactors: {
      formula: "0.6 * avg_7d_demand + 0.4 * avg_28d_demand",
      weights: { sevenDay: 0.6, twentyEightDay: 0.4 },
      avg7dDemand,
      avg28dDemand,
      forecastDailyDemand,
      usableInventory: input.usableInventory,
      daysOfCoverage,
      reorderPoint,
      safetyStockUnits,
      demandStdDev,
      demandVariabilityCv,
      dataCompleteness,
      observationCount,
      suddenSpikeDetected,
      confidenceRationale,
      primaryReason: reasons[0] ?? "Calculated from consumption history.",
      reasons,
    },
  };
}

export function buildInventoryProjection(
  usableInventory: number,
  forecastDailyDemand: number,
  reorderPoint: number,
  safetyStockUnits: number,
  referenceDate: string,
  horizonDays: 7 | 30
): InventoryProjectionPoint[] {
  const points: InventoryProjectionPoint[] = [];
  for (let day = 0; day <= horizonDays; day++) {
    const remaining = Math.max(
      0,
      roundTo(usableInventory - day * forecastDailyDemand, 2)
    );
    points.push({
      day,
      date: addDaysToIsoDate(referenceDate, day),
      projectedInventory: remaining,
      reorderPoint,
      safetyStockUnits,
    });
  }
  return points;
}

/**
 * Evaluates forecast accuracy against held-out trailing days using rolling origin.
 * Requires at least 35 sorted daily points so a 28-day window precedes each holdout day.
 */
export function evaluateForecastHoldout(
  dailyConsumptions: DailyConsumptionPoint[],
  holdoutDays = 7,
  strategy: ForecastStrategy = defaultForecastStrategy
): HoldoutEvaluationResult {
  const sorted = [...dailyConsumptions].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  if (sorted.length < 28 + holdoutDays) {
    return {
      mae: 0,
      rmse: 0,
      mapePercent: null,
      bias: 0,
      sampleCount: 0,
      methodologyNote: `Insufficient observations (${sorted.length}) for ${holdoutDays}-day holdout evaluation (requires >= ${28 + holdoutDays}).`,
    };
  }

  const splitIndex = sorted.length - holdoutDays;
  const historySlice = sorted.slice(0, splitIndex);
  const holdoutSlice = sorted.slice(splitIndex);

  const last28 = historySlice.slice(-28).map((p) => p.quantity);
  const last7 = historySlice.slice(-7).map((p) => p.quantity);
  const predicted = strategy.computeDailyForecast(
    computeMean(last7),
    computeMean(last28)
  );

  let absErrSum = 0;
  let sqErrSum = 0;
  let signedErrSum = 0;
  let pctErrSum = 0;
  let nonZeroCount = 0;

  for (const actualPoint of holdoutSlice) {
    const err = predicted - actualPoint.quantity;
    absErrSum += Math.abs(err);
    sqErrSum += err * err;
    signedErrSum += err;
    if (actualPoint.quantity > 0) {
      pctErrSum += Math.abs(err) / actualPoint.quantity;
      nonZeroCount++;
    }
  }

  const n = holdoutSlice.length;
  return {
    mae: roundTo(absErrSum / n, 4),
    rmse: roundTo(Math.sqrt(sqErrSum / n), 4),
    mapePercent:
      nonZeroCount > 0 ? roundTo((pctErrSum / nonZeroCount) * 100, 2) : null,
    bias: roundTo(signedErrSum / n, 4),
    sampleCount: n,
    methodologyNote: `Static 7d/28d weighted forecast evaluated across trailing ${n}-day holdout window. Does not capture seasonality or external outbreak shocks.`,
  };
}
