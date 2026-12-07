import { and, count, desc, eq, notInArray } from "drizzle-orm";
import { getDb } from "@/database";
import {
  auditLogs,
  consumptionRecords,
  expiryPredictions,
  facilities,
  inventoryBatches,
  inventoryMovements,
  medicines,
  procurementRecommendations,
  routeEstimates,
  stockoutPredictions,
  suppliers,
  transferAllocations,
  transferProposals,
  users,
} from "@/database/schema";
import {
  buildInventoryProjection,
  evaluateForecastHoldout,
} from "@/forecasting/engine";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { computeUsableQuantity } from "@/lib/inventory";
import { getRejectedCandidatesSnapshot, getTodayIsoDate } from "@/services/pipeline";

interface DashboardFilters {
  facilityId?: number;
  medicineId?: number;
  severity?: "critical" | "high" | "moderate" | "low";
  dateFrom?: string;
  dateTo?: string;
}

function matchesStockoutDashboardFilters(
  s: typeof stockoutPredictions.$inferSelect,
  filters?: DashboardFilters
): boolean {
  if (!filters) return true;
  if (filters.facilityId && s.facilityId !== filters.facilityId) return false;
  if (filters.medicineId && s.medicineId !== filters.medicineId) return false;
  if (filters.severity && s.riskLevel !== filters.severity) return false;
  if (
    filters.dateFrom &&
    s.projectedStockoutDate &&
    s.projectedStockoutDate < filters.dateFrom
  ) {
    return false;
  }
  if (
    filters.dateTo &&
    s.projectedStockoutDate &&
    s.projectedStockoutDate > filters.dateTo
  ) {
    return false;
  }
  return true;
}

function matchesProposalDashboardFilters(
  p: typeof transferProposals.$inferSelect,
  filters?: DashboardFilters
): boolean {
  if (!filters) return true;
  if (
    filters.facilityId &&
    p.sourceFacilityId !== filters.facilityId &&
    p.destinationFacilityId !== filters.facilityId
  ) {
    return false;
  }
  if (filters.medicineId && p.medicineId !== filters.medicineId) return false;
  if (filters.severity && p.destinationRiskBefore !== filters.severity) {
    return false;
  }
  return true;
}

export async function getDashboardData(filters?: DashboardFilters) {
  const db = getDb();
  const currencyCode = getDefaultCurrencyCode();

  const [
    allFacilities,
    allMedicines,
    allStockouts,
    allExpiry,
    allProposals,
    allProcurement,
    recentAudits,
  ] = await Promise.all([
    db.select().from(facilities),
    db.select().from(medicines),
    db.select().from(stockoutPredictions),
    db.select().from(expiryPredictions),
    db.select().from(transferProposals),
    db.select().from(procurementRecommendations),
    db
      .select()
      .from(auditLogs)
      .where(
        notInArray(auditLogs.entityType, [
          "USER_SESSION",
          "USER_CREDENTIAL_SYNC",
        ])
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(12),
  ]);

  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));

  const filteredStockouts = allStockouts.filter((s) =>
    matchesStockoutDashboardFilters(s, filters)
  );
  const filteredExpiry = allExpiry.filter(
    (e) =>
      (!filters?.facilityId || e.facilityId === filters.facilityId) &&
      (!filters?.medicineId || e.medicineId === filters.medicineId)
  );
  const filteredProposals = allProposals.filter((p) =>
    matchesProposalDashboardFilters(p, filters)
  );
  const filteredProc = allProcurement.filter(
    (p) =>
      (!filters?.facilityId || p.facilityId === filters.facilityId) &&
      (!filters?.medicineId || p.medicineId === filters.medicineId)
  );

  const criticalAlerts = filteredStockouts.filter(
    (s) => s.riskLevel === "critical"
  );
  const highRiskItems = filteredStockouts.filter(
    (s) => s.riskLevel === "high"
  );
  const approachingExpiry = filteredExpiry.filter(
    (e) => e.riskWindow === "7d" || e.riskWindow === "30d"
  );
  const pendingTransfers = filteredProposals.filter(
    (p) => p.status === "pending"
  );

  const totalProcWithout = filteredProc.reduce(
    (sum, p) => sum + Number(p.estimatedCostWithoutTransfer),
    0
  );
  const totalProcAfter = filteredProc.reduce(
    (sum, p) => sum + Number(p.estimatedCostAfterTransfer),
    0
  );

  const riskBreakdown = (["critical", "high", "moderate", "low"] as const).map(
    (level) => ({
      level,
      count: filteredStockouts.filter((s) => s.riskLevel === level).length,
    })
  );

  const facA = allFacilities.find((f) => f.code === "FAC-A");
  const facB = allFacilities.find((f) => f.code === "FAC-B");
  const medX = allMedicines.find((m) => m.sku === "MED-X");
  const challengeStockout =
    facA && medX
      ? allStockouts.find(
          (s) => s.facilityId === facA.id && s.medicineId === medX.id
        )
      : undefined;
  const challengeProposal =
    facA && facB && medX
      ? allProposals.find(
          (p) =>
            p.sourceFacilityId === facB.id &&
            p.destinationFacilityId === facA.id &&
            p.medicineId === medX.id
        )
      : undefined;

  return {
    currencyCode,
    kpis: {
      totalFacilities: allFacilities.length,
      totalMedicinesMonitored: allMedicines.length,
      criticalStockoutAlerts: criticalAlerts.length,
      highRiskMedicineCount: highRiskItems.length,
      approachingExpiryBatches: approachingExpiry.length,
      availableRedistributionOpportunities: pendingTransfers.length,
      estimatedProcurementWithoutTransfer:
        Math.round(totalProcWithout * 100) / 100,
      estimatedProcurementAfterTransfer: Math.round(totalProcAfter * 100) / 100,
    },
    riskBreakdown,
    topCriticalAlerts: criticalAlerts
      .sort(
        (a, b) =>
          Number(a.daysOfCoverage ?? 999) - Number(b.daysOfCoverage ?? 999)
      )
      .slice(0, 8)
      .map((s) => ({
        facilityId: s.facilityId,
        facilityCode: facMap.get(s.facilityId)?.code ?? "",
        facilityName: facMap.get(s.facilityId)?.name ?? "",
        medicineId: s.medicineId,
        medicineSku: medMap.get(s.medicineId)?.sku ?? "",
        medicineName: medMap.get(s.medicineId)?.name ?? "",
        usableInventory: s.usableInventory,
        forecastDailyDemand: Number(s.forecastDailyDemand),
        daysOfCoverage: s.daysOfCoverage ? Number(s.daysOfCoverage) : null,
        projectedStockoutDate: s.projectedStockoutDate,
        riskLevel: s.riskLevel,
      })),
    challengeHighlight: challengeStockout
      ? {
          facilityA: facA?.name ?? "Facility A",
          medicineX: medX?.name ?? "Medicine X",
          usableInventory: challengeStockout.usableInventory,
          daysOfCoverage: challengeStockout.daysOfCoverage
            ? Number(challengeStockout.daysOfCoverage)
            : null,
          riskLevel: challengeStockout.riskLevel,
          proposalCode: challengeProposal?.proposalCode ?? null,
          proposalStatus: challengeProposal?.status ?? null,
          proposedQuantity: challengeProposal?.proposedQuantity ?? null,
        }
      : null,
    recentDecisions: recentAudits.map((a) => ({
      id: a.id,
      entityType: a.entityType,
      entityId: a.entityId,
      action: a.action,
      actorRole: a.actorRole,
      reason: a.reason,
      createdAt: a.createdAt.toISOString(),
    })),
    filterOptions: {
      facilities: allFacilities.map((f) => ({
        id: f.id,
        code: f.code,
        name: f.name,
      })),
      medicines: allMedicines.map((m) => ({
        id: m.id,
        sku: m.sku,
        name: m.name,
      })),
    },
  };
}

function groupByKey<T>(items: T[], getKey: (item: T) => number): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const item of items) {
    const k = getKey(item);
    const list = map.get(k);
    if (list) {
      list.push(item);
    } else {
      map.set(k, [item]);
    }
  }
  return map;
}

export async function getFacilitiesOverview() {
  const db = getDb();
  const [allFacilities, allBatches, allStockouts, allExpiry] = await Promise.all([
    db.select().from(facilities),
    db.select().from(inventoryBatches),
    db.select().from(stockoutPredictions),
    db.select().from(expiryPredictions),
  ]);

  const batchesByFac = groupByKey(allBatches, (b) => b.facilityId);
  const stockoutsByFac = groupByKey(allStockouts, (s) => s.facilityId);
  const expiryByFac = groupByKey(allExpiry, (e) => e.facilityId);

  return allFacilities
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((f) => {
      const facBatches = batchesByFac.get(f.id) ?? [];
      const facStockouts = stockoutsByFac.get(f.id) ?? [];
      const facExpiry = expiryByFac.get(f.id) ?? [];

      const totalOnHand = facBatches.reduce((s, b) => s + b.onHandQuantity, 0);
      const totalReserved = facBatches.reduce(
        (s, b) => s + b.reservedQuantity,
        0
      );
      const totalUsable = computeUsableQuantity(totalOnHand, totalReserved);
      const totalIncoming = facBatches.reduce(
        (s, b) => s + b.confirmedIncomingQuantity,
        0
      );

      return {
        ...f,
        batchCount: facBatches.length,
        skusMonitored: new Set(facBatches.map((b) => b.medicineId)).size,
        totalOnHand,
        totalReserved,
        totalUsable,
        totalIncoming,
        criticalCount: facStockouts.filter((s) => s.riskLevel === "critical")
          .length,
        highRiskCount: facStockouts.filter((s) => s.riskLevel === "high").length,
        expiringSoonCount: facExpiry.filter(
          (e) => e.riskWindow === "7d" || e.riskWindow === "30d"
        ).length,
      };
    });
}

export async function getMedicinesInventory(params?: {
  search?: string;
  facilityId?: number;
  page?: number;
  pageSize?: number;
}) {
  const db = getDb();
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 25;
  const search = params?.search?.trim().toLowerCase() ?? "";

  const [allMeds, allBatches, allFacilities, allSuppliers] = await Promise.all([
    db.select().from(medicines),
    db.select().from(inventoryBatches),
    db.select().from(facilities),
    db.select().from(suppliers),
  ]);

  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const supMap = new Map(allSuppliers.map((s) => [s.medicineId, s]));

  const filteredMeds = allMeds
    .filter((m) => {
      if (!search) return true;
      return (
        m.sku.toLowerCase().includes(search) ||
        m.name.toLowerCase().includes(search) ||
        m.genericName.toLowerCase().includes(search)
      );
    })
    .sort((a, b) => a.sku.localeCompare(b.sku));

  const total = filteredMeds.length;
  const offset = (page - 1) * pageSize;
  const pagedMeds = filteredMeds.slice(offset, offset + pageSize);

  const items = pagedMeds.map((m) => {
    const medBatches = allBatches
      .filter((b) => {
        if (b.medicineId !== m.id) return false;
        if (params?.facilityId && b.facilityId !== params.facilityId)
          return false;
        return true;
      })
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))
      .map((b) => ({
        ...b,
        facilityCode: facMap.get(b.facilityId)?.code ?? "",
        facilityName: facMap.get(b.facilityId)?.name ?? "",
        usableQuantity: computeUsableQuantity(
          b.onHandQuantity,
          b.reservedQuantity
        ),
      }));

    const supplier = supMap.get(m.id);
    return {
      ...m,
      unitCost: Number(m.unitCost),
      supplier: supplier
        ? {
            name: supplier.name,
            leadTimeDays: supplier.leadTimeDays,
            minOrderQuantity: supplier.minOrderQuantity,
            packSize: supplier.packSize,
            unitPrice: Number(supplier.unitPrice),
          }
        : null,
      totalOnHand: medBatches.reduce((s, b) => s + b.onHandQuantity, 0),
      totalReserved: medBatches.reduce((s, b) => s + b.reservedQuantity, 0),
      totalUsable: medBatches.reduce((s, b) => s + b.usableQuantity, 0),
      totalIncoming: medBatches.reduce(
        (s, b) => s + b.confirmedIncomingQuantity,
        0
      ),
      batches: medBatches,
    };
  });

  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getPredictiveAnalyticsData(params?: {
  facilityId?: number;
  medicineId?: number;
  detailFacilityId?: number;
  detailMedicineId?: number;
  severity?: "critical" | "high" | "moderate" | "low";
  page?: number;
  pageSize?: number;
}) {
  const db = getDb();
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 25;
  const referenceDate = getTodayIsoDate();

  const [allPredictions, allFacilities, allMedicines] = await Promise.all([
    db.select().from(stockoutPredictions),
    db.select().from(facilities),
    db.select().from(medicines),
  ]);

  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));

  const filtered = allPredictions
    .filter((p) => {
      if (params?.facilityId && p.facilityId !== params.facilityId) return false;
      if (params?.medicineId && p.medicineId !== params.medicineId) return false;
      if (params?.severity && p.riskLevel !== params.severity) return false;
      return true;
    })
    .sort((a, b) => {
      const aCov = a.daysOfCoverage ? Number(a.daysOfCoverage) : 9999;
      const bCov = b.daysOfCoverage ? Number(b.daysOfCoverage) : 9999;
      return aCov - bCov;
    });

  const total = filtered.length;
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const items = paged.map((p) => {
    const forecast = Number(p.forecastDailyDemand);
    return {
      ...p,
      facilityCode: facMap.get(p.facilityId)?.code ?? "",
      facilityName: facMap.get(p.facilityId)?.name ?? "",
      medicineSku: medMap.get(p.medicineId)?.sku ?? "",
      medicineName: medMap.get(p.medicineId)?.name ?? "",
      avg7dDemand: Number(p.avg7dDemand),
      avg28dDemand: Number(p.avg28dDemand),
      forecastDailyDemand: forecast,
      demandStdDev: Number(p.demandStdDev),
      demandVariabilityCv: Number(p.demandVariabilityCv),
      dataCompleteness: Number(p.dataCompleteness),
      daysOfCoverage: p.daysOfCoverage ? Number(p.daysOfCoverage) : null,
      projection7d: buildInventoryProjection(
        p.usableInventory,
        forecast,
        p.reorderPoint,
        p.safetyStockUnits,
        referenceDate,
        7
      ),
      projection30d: buildInventoryProjection(
        p.usableInventory,
        forecast,
        p.reorderPoint,
        p.safetyStockUnits,
        referenceDate,
        30
      ),
    };
  });

  // Also include historical consumption & holdout validation for the top selected pair
  let selectedDetail: {
    facilityCode: string;
    medicineSku: string;
    history30d: Array<{ date: string; quantity: number }>;
    holdoutEvaluation: ReturnType<typeof evaluateForecastHoldout>;
  } | null = null;

  const focusItem =
    (params?.detailFacilityId && params?.detailMedicineId
      ? items.find(
          (i) =>
            i.facilityId === params.detailFacilityId &&
            i.medicineId === params.detailMedicineId
        )
      : undefined) ?? items[0];
  if (focusItem) {
    const cons = await db
      .select()
      .from(consumptionRecords)
      .where(
        and(
          eq(consumptionRecords.facilityId, focusItem.facilityId),
          eq(consumptionRecords.medicineId, focusItem.medicineId)
        )
      );
    const pairCons = cons
      .sort((a, b) => a.consumptionDate.localeCompare(b.consumptionDate))
      .map((c) => ({ date: c.consumptionDate, quantity: c.quantityConsumed }));

    selectedDetail = {
      facilityCode: focusItem.facilityCode,
      medicineSku: focusItem.medicineSku,
      history30d: pairCons.slice(-30),
      holdoutEvaluation: evaluateForecastHoldout(pairCons, 7),
    };
  }

  return {
    items,
    selectedDetail,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getExpiryIntelligenceData(params?: {
  facilityId?: number;
  medicineId?: number;
  window?: "7d" | "30d" | "safe";
}) {
  const db = getDb();
  const [allExpiry, allBatches, allFacilities, allMedicines] = await Promise.all([
    db.select().from(expiryPredictions),
    db.select().from(inventoryBatches),
    db.select().from(facilities),
    db.select().from(medicines),
  ]);

  const batchMap = new Map(allBatches.map((b) => [b.id, b]));
  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));

  const filtered = allExpiry
    .filter((e) => {
      if (params?.facilityId && e.facilityId !== params.facilityId) return false;
      if (params?.medicineId && e.medicineId !== params.medicineId) return false;
      if (params?.window && e.riskWindow !== params.window) return false;
      return true;
    })
    .sort((a, b) => a.daysToExpiry - b.daysToExpiry);

  const items = filtered.map((e) => {
    const batch = batchMap.get(e.batchId);
    const usableQuantity = batch
      ? computeUsableQuantity(batch.onHandQuantity, batch.reservedQuantity)
      : 0;
    return {
      ...e,
      batchNumber: batch?.batchNumber ?? "",
      expiryDate: batch?.expiryDate ?? "",
      storageRequirement: batch?.storageRequirement ?? "ambient",
      usableQuantity,
      facilityCode: facMap.get(e.facilityId)?.code ?? "",
      facilityName: facMap.get(e.facilityId)?.name ?? "",
      medicineSku: medMap.get(e.medicineId)?.sku ?? "",
      medicineName: medMap.get(e.medicineId)?.name ?? "",
      potentialWastageValue: Number(e.potentialWastageValue),
    };
  });

  const expiring7d = items.filter((i) => i.daysToExpiry <= 7);
  const expiring30d = items.filter((i) => i.daysToExpiry <= 30);

  return {
    summary: {
      expiring7dCount: expiring7d.length,
      expiring30dCount: expiring30d.length,
      totalExpectedUnconsumedUnits: items.reduce(
        (s, i) => s + i.expectedUnconsumedUnits,
        0
      ),
      totalPotentialWastageValue:
        Math.round(
          items.reduce((s, i) => s + i.potentialWastageValue, 0) * 100
        ) / 100,
      totalRedistributionEligibleUnits: items.reduce(
        (s, i) => s + i.redistributionEligibleUnits,
        0
      ),
      currencyCode: items[0]?.currencyCode ?? getDefaultCurrencyCode(),
    },
    items,
  };
}

function facilitySummary(fac?: typeof facilities.$inferSelect) {
  return fac ? { code: fac.code, name: fac.name } : { code: "", name: "" };
}

function medicineSummary(med?: typeof medicines.$inferSelect) {
  if (!med) {
    return {
      sku: "",
      name: "",
      strength: "",
      formulation: "",
      storageRequirement: "ambient" as const,
    };
  }
  return {
    sku: med.sku,
    name: med.name,
    strength: med.strength,
    formulation: med.formulation,
    storageRequirement: med.storageRequirement,
  };
}

function formatRedistributionProposalRow(
  p: typeof transferProposals.$inferSelect,
  facMap: Map<number, typeof facilities.$inferSelect>,
  medMap: Map<number, typeof medicines.$inferSelect>,
  allocsByProposal: Map<number, Array<typeof transferAllocations.$inferSelect>>
) {
  const src = facilitySummary(facMap.get(p.sourceFacilityId));
  const dst = facilitySummary(facMap.get(p.destinationFacilityId));
  const med = medicineSummary(medMap.get(p.medicineId));
  const snap = p.originalSnapshot as { explanation?: string } | null;

  return {
    ...p,
    destinationCoverageAfterDays: Number(p.destinationCoverageAfterDays),
    priorityScore: Number(p.priorityScore),
    sourceFacilityCode: src.code,
    sourceFacilityName: src.name,
    destinationFacilityCode: dst.code,
    destinationFacilityName: dst.name,
    medicineSku: med.sku,
    medicineName: med.name,
    medicineStrength: med.strength,
    medicineFormulation: med.formulation,
    storageRequirement: med.storageRequirement,
    explanation: snap?.explanation ?? "",
    allocations: allocsByProposal.get(p.id) ?? [],
  };
}

export async function getRedistributionPlannerData(params?: {
  status?: "pending" | "approved" | "modified" | "rejected";
  medicineId?: number;
}) {
  const db = getDb();
  const [allProposals, allAllocations, allFacilities, allMedicines, rejectedCandidates] =
    await Promise.all([
      db.select().from(transferProposals).orderBy(desc(transferProposals.priorityScore)),
      db.select().from(transferAllocations),
      db.select().from(facilities),
      db.select().from(medicines),
      getRejectedCandidatesSnapshot(db),
    ]);

  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));
  const allocsByProposal = groupByKey(allAllocations, (a) => a.transferProposalId);

  const filtered = allProposals.filter((p) => {
    if (params?.status && p.status !== params.status) return false;
    if (params?.medicineId && p.medicineId !== params.medicineId) return false;
    return true;
  });

  const proposals = filtered.map((p) =>
    formatRedistributionProposalRow(p, facMap, medMap, allocsByProposal)
  );

  return {
    proposals,
    rejectedCandidates: rejectedCandidates.slice(0, 40),
    algorithmNote:
      "Deterministic greedy FEFO matching heuristic (prioritizes urgency, expiry mitigation, donor safety reserve, storage compatibility, and route ETA). Transfer proposals never move inventory until explicitly approved by an authorized ADMIN.",
  };
}

function formatProcurementPlannerRow(
  p: typeof procurementRecommendations.$inferSelect,
  fac: typeof facilities.$inferSelect | undefined,
  med: typeof medicines.$inferSelect | undefined,
  sup: typeof suppliers.$inferSelect | undefined
) {
  const costWithout = Number(p.estimatedCostWithoutTransfer);
  const costAfter = Number(p.estimatedCostAfterTransfer);
  return {
    ...p,
    facilityCode: fac?.code ?? "",
    facilityName: fac?.name ?? "",
    medicineSku: med?.sku ?? "",
    medicineName: med?.name ?? "",
    supplierName: sup?.name ?? "",
    leadTimeDays: sup?.leadTimeDays ?? 0,
    minOrderQuantity: sup?.minOrderQuantity ?? 0,
    packSize: sup?.packSize ?? 1,
    unitPrice: sup ? Number(sup.unitPrice) : 0,
    forecastDailyDemand: Number(p.forecastDailyDemand),
    leadTimeDemand: Number(p.leadTimeDemand),
    estimatedCostWithoutTransfer: costWithout,
    estimatedCostAfterTransfer: costAfter,
    estimatedSavings:
      Math.round(Math.max(0, costWithout - costAfter) * 100) / 100,
  };
}

export async function getProcurementPlannerData(params?: {
  facilityId?: number;
  medicineId?: number;
  urgency?: "immediate" | "urgent" | "planned" | "none";
}) {
  const db = getDb();
  const [allProc, allFacilities, allMedicines, allSuppliers] = await Promise.all([
    db.select().from(procurementRecommendations),
    db.select().from(facilities),
    db.select().from(medicines),
    db.select().from(suppliers),
  ]);

  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));
  const supMap = new Map(allSuppliers.map((s) => [s.id, s]));
  const urgencyRank = { immediate: 0, urgent: 1, planned: 2, none: 3 } as const;

  const items = allProc
    .filter(
      (p) =>
        (!params?.facilityId || p.facilityId === params.facilityId) &&
        (!params?.medicineId || p.medicineId === params.medicineId) &&
        (!params?.urgency || p.urgency === params.urgency) &&
        (p.recommendedQuantityWithoutTransfer > 0 ||
          p.recommendedQuantityAfterTransfer > 0 ||
          p.approvedRedistributionInUnits > 0)
    )
    .sort(
      (a, b) =>
        urgencyRank[a.urgency] - urgencyRank[b.urgency] ||
        b.recommendedQuantityWithoutTransfer -
          a.recommendedQuantityWithoutTransfer
    )
    .map((p) =>
      formatProcurementPlannerRow(
        p,
        facMap.get(p.facilityId),
        medMap.get(p.medicineId),
        supMap.get(p.supplierId)
      )
    );

  const totalWithout = items.reduce(
    (s, i) => s + i.estimatedCostWithoutTransfer,
    0
  );
  const totalAfter = items.reduce(
    (s, i) => s + i.estimatedCostAfterTransfer,
    0
  );

  return {
    summary: {
      currencyCode: items[0]?.currencyCode ?? getDefaultCurrencyCode(),
      totalCostWithoutTransfer: Math.round(totalWithout * 100) / 100,
      totalCostAfterTransfer: Math.round(totalAfter * 100) / 100,
      totalSavingsFromRedistribution:
        Math.round(Math.max(0, totalWithout - totalAfter) * 100) / 100,
      immediateCount: items.filter((i) => i.urgency === "immediate").length,
      urgentCount: items.filter((i) => i.urgency === "urgent").length,
    },
    items,
  };
}

export async function getSupplyNetworkMapData() {
  const db = getDb();
  const [allFacilities, allStockouts, allProposals, allRoutes, allMedicines] =
    await Promise.all([
      db.select().from(facilities),
      db.select().from(stockoutPredictions),
      db.select().from(transferProposals),
      db.select().from(routeEstimates),
      db.select().from(medicines),
    ]);

  const medMap = new Map(allMedicines.map((m) => [m.id, m]));
  const stockoutsByFac = groupByKey(allStockouts, (s) => s.facilityId);
  const routeMap = new Map(
    allRoutes.map((r) => [
      `${r.originFacilityId}:${r.destinationFacilityId}`,
      r,
    ])
  );

  const nodes = allFacilities.map((f) => {
    const stockouts = stockoutsByFac.get(f.id) ?? [];
    const criticalCount = stockouts.filter(
      (s) => s.riskLevel === "critical"
    ).length;
    const highCount = stockouts.filter((s) => s.riskLevel === "high").length;
    const isDonor = allProposals.some(
      (p) => p.sourceFacilityId === f.id && p.status !== "rejected"
    );

    return {
      ...f,
      criticalCount,
      highCount,
      isDonor,
      nodeStatus:
        criticalCount > 0
          ? ("critical" as const)
          : highCount > 0
            ? ("high" as const)
            : isDonor
              ? ("donor" as const)
              : ("healthy" as const),
    };
  });

  const links = allProposals.map((p) => {
    const route = routeMap.get(
      `${p.sourceFacilityId}:${p.destinationFacilityId}`
    );
    return {
      proposalId: p.id,
      proposalCode: p.proposalCode,
      sourceFacilityId: p.sourceFacilityId,
      destinationFacilityId: p.destinationFacilityId,
      medicineSku: medMap.get(p.medicineId)?.sku ?? "",
      medicineName: medMap.get(p.medicineId)?.name ?? "",
      quantity: p.approvedQuantity ?? p.proposedQuantity,
      status: p.status,
      estimatedEtaMinutes: p.estimatedEtaMinutes,
      distanceKm: route ? Number(route.distanceKm) : null,
      routeSource: route?.source ?? "simulated_fallback",
    };
  });

  return { nodes, links };
}

type AuditUserSummary = {
  id: number;
  email: string;
  fullName: string;
  role: "ADMIN" | "ANALYST";
};

function resolvePublicSafeActor(
  actorUserId: number | null,
  actorRole: string | null,
  includeActorDetails: boolean,
  userMap: Map<number, AuditUserSummary>
): { actorUserId: number | null; actorEmail: string | null; actorName: string } {
  if (!includeActorDetails) {
    return {
      actorUserId: null,
      actorEmail: null,
      actorName: actorRole ? `Authorized ${actorRole}` : "System Engine",
    };
  }
  const user = actorUserId ? userMap.get(actorUserId) : undefined;
  return {
    actorUserId,
    actorEmail: actorUserId ? (user?.email ?? "system") : null,
    actorName: actorUserId ? (user?.fullName ?? "System") : "System Engine",
  };
}

export async function getAuditCenterData(
  page = 1,
  pageSize = 30,
  includeActorDetails = false
) {
  const db = getDb();
  const offset = (page - 1) * pageSize;
  const publicAuditFilter = includeActorDetails
    ? undefined
    : notInArray(auditLogs.entityType, ["USER_SESSION", "USER_CREDENTIAL_SYNC"]);

  const [
    pagedAuditsRaw,
    totalCountRows,
    allMovements,
    allUsers,
    allFacilities,
    allMedicines,
  ] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(publicAuditFilter)
      .orderBy(desc(auditLogs.createdAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ total: count() }).from(auditLogs).where(publicAuditFilter),
    db
      .select()
      .from(inventoryMovements)
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(100),
    includeActorDetails
      ? db
          .select({
            id: users.id,
            email: users.email,
            fullName: users.fullName,
            role: users.role,
          })
          .from(users)
      : Promise.resolve([] as AuditUserSummary[]),
    db.select().from(facilities),
    db.select().from(medicines),
  ]);

  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  const facMap = new Map(allFacilities.map((f) => [f.id, f]));
  const medMap = new Map(allMedicines.map((m) => [m.id, m]));

  const total = Number(totalCountRows[0]?.total ?? 0);
  const pagedAudits = pagedAuditsRaw.map((a) => ({
    ...a,
    ...resolvePublicSafeActor(
      a.actorUserId,
      a.actorRole,
      includeActorDetails,
      userMap
    ),
  }));

  const movements = allMovements.map((m) => {
    const safeActor = resolvePublicSafeActor(
      m.actorUserId,
      null,
      includeActorDetails,
      userMap
    );
    return {
      ...m,
      facilityCode: facMap.get(m.facilityId)?.code ?? "",
      medicineSku: medMap.get(m.medicineId)?.sku ?? "",
      actorUserId: safeActor.actorUserId,
      actorEmail: safeActor.actorEmail,
    };
  });

  return {
    auditLogs: pagedAudits,
    movements,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}
