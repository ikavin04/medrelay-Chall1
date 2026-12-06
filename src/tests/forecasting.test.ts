import { describe, expect, it } from "vitest";
import {
  addDaysToIsoDate,
  buildInventoryProjection,
  computeStockoutForecast,
  evaluateForecastHoldout,
} from "@/forecasting/engine";
import { type DailyConsumptionPoint } from "@/forecasting/types";

function makeSeries(
  endDate: string,
  days: number,
  pattern: number[]
): DailyConsumptionPoint[] {
  const out: DailyConsumptionPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDaysToIsoDate(endDate, -i);
    const qty = pattern[(days - 1 - i) % pattern.length] ?? 0;
    out.push({ date, quantity: qty });
  }
  return out;
}

describe("Predictive stockout & forecasting engine", () => {
  it("computes weighted 0.6*7d + 0.4*28d demand and ~4 days coverage for Facility A Medicine X", () => {
    // 28 days of [1, 1, 1, 2] -> 28d avg = 1.25; last 7 days -> [1,1,1,2,1,1,1] or [1,1,2,1,1,1,2]
    const history = makeSeries("2026-12-06", 90, [1, 1, 1, 2]);
    const result = computeStockoutForecast({
      dailyConsumptions: history,
      usableInventory: 5,
      leadTimeDays: 5,
      safetyDays: 7,
      referenceDate: "2026-12-06",
    });

    const expectedForecast =
      0.6 * result.avg7dDemand + 0.4 * result.avg28dDemand;
    expect(result.forecastDailyDemand).toBeCloseTo(expectedForecast, 3);
    expect(result.daysOfCoverage).not.toBeNull();
    expect(result.daysOfCoverage!).toBeGreaterThanOrEqual(3.5);
    expect(result.daysOfCoverage!).toBeLessThanOrEqual(4.2);
    expect(result.riskLevel).toBe("critical");
    expect(result.dataConfidence).toBe("high");
    expect(result.projectedStockoutDate).not.toBeNull();
    expect(result.reorderPoint).toBeGreaterThan(result.safetyStockUnits);
  });

  it("handles zero consumption safely without division by zero or fake stockout dates", () => {
    const history = makeSeries("2026-12-06", 30, [0]);
    const result = computeStockoutForecast({
      dailyConsumptions: history,
      usableInventory: 25,
      leadTimeDays: 4,
      safetyDays: 7,
      referenceDate: "2026-12-06",
    });

    expect(result.forecastDailyDemand).toBe(0);
    expect(result.daysOfCoverage).toBeNull();
    expect(result.projectedStockoutDate).toBeNull();
    expect(result.riskLevel).toBe("low");
  });

  it("handles insufficient historical data and flags low confidence", () => {
    const history = makeSeries("2026-12-06", 5, [3, 4, 2, 3, 3]);
    const result = computeStockoutForecast({
      dailyConsumptions: history,
      usableInventory: 12,
      leadTimeDays: 4,
      safetyDays: 7,
      referenceDate: "2026-12-06",
    });

    expect(result.observationCount).toBe(5);
    expect(result.dataCompleteness).toBeCloseTo(5 / 28, 3);
    expect(result.dataConfidence).toBe("low");
    expect(result.daysOfCoverage).toBeCloseTo(4, 1);
  });

  it("handles missing consumption records safely", () => {
    const result = computeStockoutForecast({
      dailyConsumptions: [],
      usableInventory: 0,
      leadTimeDays: 5,
      safetyDays: 7,
      referenceDate: "2026-12-06",
    });

    expect(result.forecastDailyDemand).toBe(0);
    expect(result.dataCompleteness).toBe(0);
    expect(result.dataConfidence).toBe("low");
    expect(result.riskLevel).toBe("moderate");
  });

  it("detects sudden consumption spikes and high demand variability", () => {
    const base = makeSeries("2026-11-29", 21, [2]);
    const spike = makeSeries("2026-12-06", 7, [10]);
    const result = computeStockoutForecast({
      dailyConsumptions: [...base, ...spike],
      usableInventory: 40,
      leadTimeDays: 5,
      safetyDays: 7,
      referenceDate: "2026-12-06",
    });

    expect(result.suddenSpikeDetected).toBe(true);
    expect(result.demandVariabilityCv).toBeGreaterThan(0.5);
    expect(result.dataConfidence).toBe("low");
  });

  it("rejects negative inventory or consumption values", () => {
    expect(() =>
      computeStockoutForecast({
        dailyConsumptions: [{ date: "2026-12-06", quantity: -3 }],
        usableInventory: 10,
        leadTimeDays: 3,
        safetyDays: 7,
        referenceDate: "2026-12-06",
      })
    ).toThrow();

    expect(() =>
      computeStockoutForecast({
        dailyConsumptions: [],
        usableInventory: -1,
        leadTimeDays: 3,
        safetyDays: 7,
        referenceDate: "2026-12-06",
      })
    ).toThrow();
  });

  it("builds 7-day and 30-day projection series and evaluates holdout error", () => {
    const history = makeSeries("2026-12-06", 60, [4, 5, 4, 3]);
    const proj7 = buildInventoryProjection(20, 4, 35, 14, "2026-12-06", 7);
    const proj30 = buildInventoryProjection(20, 4, 35, 14, "2026-12-06", 30);

    expect(proj7).toHaveLength(8);
    expect(proj7[5]?.projectedInventory).toBe(0);
    expect(proj30).toHaveLength(31);

    const holdout = evaluateForecastHoldout(history, 7);
    expect(holdout.sampleCount).toBe(7);
    expect(holdout.mae).toBeGreaterThanOrEqual(0);
    expect(holdout.rmse).toBeGreaterThanOrEqual(holdout.mae);
  });
});
