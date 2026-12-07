import { sql } from "drizzle-orm";
import { getDb } from "@/database";
import { syncDemoUserCredentials } from "@/database/credentials";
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
} from "@/database/schema";
import {
  buildAll48Medicines,
  createMulberry32,
  FACILITY_TEMPLATES,
} from "@/database/seed-fixtures";
import { addDaysToIsoDate } from "@/forecasting/engine";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { computeUsableQuantity } from "@/lib/inventory";
import {
  getTodayIsoDate,
  recomputeSupplyIntelligence,
} from "@/services/pipeline";
import { computeSimulatedRoute } from "@/services/routes";

export interface SeedResult {
  facilitiesCount: number;
  medicinesCount: number;
  batchesCount: number;
  consumptionRecordsCount: number;
  routesCount: number;
  stockoutPredictionsCount: number;
  transferProposalsCount: number;
  procurementCount: number;
}

function populateRemainingSeedPairs(params: {
  insertedMedicines: Array<typeof medicines.$inferSelect>;
  insertedFacilities: Array<typeof facilities.$inferSelect>;
  referenceDate: string;
  rand: () => number;
  batchRows: Array<typeof inventoryBatches.$inferInsert>;
  add90dPattern: (
    facilityId: number,
    medicineId: number,
    dailyPattern: number[],
    days?: number
  ) => void;
}) {
  const {
    insertedMedicines,
    insertedFacilities,
    referenceDate,
    rand,
    batchRows,
    add90dPattern,
  } = params;

  for (let mIdx = 3; mIdx < insertedMedicines.length; mIdx++) {
    const med = insertedMedicines[mIdx]!;
    const selectedFacIndices = new Set<number>([
      mIdx % 12,
      (mIdx + 2) % 12,
      (mIdx + 5) % 12,
      (mIdx + 8) % 12,
    ]);

    let roleCounter = 0;
    for (const fIdx of selectedFacIndices) {
      const fac = insertedFacilities[fIdx]!;
      if (med.storageRequirement !== "ambient" && !fac.hasColdChain) {
        continue;
      }

      const role = roleCounter++;
      const baseDemand = 1 + Math.floor(rand() * 5);
      const onHand = computeSeedOnHand(role, baseDemand, mIdx);
      const reserved = role === 1 ? Math.min(5, Math.floor(onHand * 0.05)) : 0;
      const incoming = role === 0 && mIdx % 4 === 0 ? 15 : 0;

      if (mIdx === 46 && role === 3) {
        add90dPattern(fac.id, med.id, [0]);
      } else if (mIdx === 47 && role === 0) {
        add90dPattern(fac.id, med.id, [2, 3, 2, 1, 2], 5);
      } else {
        add90dPattern(fac.id, med.id, [
          baseDemand,
          Math.max(0, baseDemand - 1),
          baseDemand + (rand() > 0.65 ? 1 : 0),
          baseDemand,
        ]);
      }

      const expDays =
        role === 2
          ? 6 + (mIdx % 18)
          : 60 + ((mIdx * 13 + role * 19) % 180);

      batchRows.push({
        batchNumber: `B-${med.sku.replace("MED-", "")}-${fac.code.replace("FAC-", "")}-1`,
        facilityId: fac.id,
        medicineId: med.id,
        strength: med.strength,
        formulation: med.formulation,
        storageRequirement: med.storageRequirement,
        onHandQuantity: onHand,
        reservedQuantity: reserved,
        confirmedIncomingQuantity: incoming,
        expiryDate: addDaysToIsoDate(referenceDate, expDays),
      });
    }
  }
}

function computeSeedOnHand(
  role: number,
  baseDemand: number,
  mIdx: number
): number {
  if (role === 0) return Math.max(3, baseDemand * (3 + (mIdx % 3)));
  if (role === 1) return baseDemand * 38 + 20;
  if (role === 2) return baseDemand * 28 + 15;
  return baseDemand * 16;
}

/**
 * Deterministically seeds or resets the synthetic dataset (12 facilities, 48 medicines,
 * 90 days of consumption, exact Challenge X/Y/Z scenario, routes, and analytics pipeline).
 */
export async function resetAndSeedSyntheticDataset(options?: {
  actorUserId?: number | null;
  reason?: string;
}): Promise<SeedResult> {
  const db = getDb();
  const referenceDate = getTodayIsoDate();
  const currencyCode = getDefaultCurrencyCode();
  const rand = createMulberry32(20261206);

  return db.transaction(async (tx) => {
    // Allow clearing inventory_movements strictly inside this authorized demo reset transaction
    await tx.execute(sql`SET LOCAL medrelay.demo_reset_active = 'on'`);

    // Clear transactional & master tables cleanly (preserving audit_logs immutably!)
    await tx.delete(procurementRecommendations);
    await tx.delete(transferAllocations);
    await tx.delete(transferProposals);
    await tx.delete(expiryPredictions);
    await tx.delete(stockoutPredictions);
    await tx.delete(routeEstimates);
    await tx.delete(consumptionRecords);
    await tx.delete(inventoryMovements);
    await tx.delete(inventoryBatches);
    await tx.delete(suppliers);
    await tx.delete(medicines);
    await tx.delete(facilities);

    // Sync demo users only when explicit DEMO_ADMIN_PASSWORD / DEMO_ANALYST_PASSWORD env vars exist
    await syncDemoUserCredentials({
      tx,
      skipIfMissing: true,
      writeAuditLog: false,
      revokeStaleSessions: true,
    });

    // 1. Insert 12 facilities
    const insertedFacilities = await tx
      .insert(facilities)
      .values(FACILITY_TEMPLATES.map((f) => ({ ...f })))
      .returning();

    const facByCode = new Map(insertedFacilities.map((f) => [f.code, f]));

    // 2. Insert 48 medicines
    const medTemplates = buildAll48Medicines();
    const insertedMedicines = await tx
      .insert(medicines)
      .values(
        medTemplates.map((m) => ({
          sku: m.sku,
          name: m.name,
          genericName: m.genericName,
          strength: m.strength,
          formulation: m.formulation,
          storageRequirement: m.storageRequirement,
          unitCost: m.unitCost.toFixed(2),
          currencyCode,
          isCriticalEssential: m.isCriticalEssential,
          defaultSafetyDays: m.defaultSafetyDays,
        }))
      )
      .returning();

    const medBySku = new Map(insertedMedicines.map((m) => [m.sku, m]));

    // 3. Insert 48 suppliers
    await tx.insert(suppliers).values(
      medTemplates.map((m, i) => {
        const med = medBySku.get(m.sku)!;
        return {
          code: `SUP-${String(i + 1).padStart(3, "0")}`,
          name:
            i % 3 === 0
              ? "Bharat MedLogistics Pvt Ltd"
              : i % 3 === 1
                ? "Deccan Pharma Distributors"
                : "Western Healthcare Supply Co",
          medicineId: med.id,
          leadTimeDays: m.leadTimeDays,
          minOrderQuantity: m.moq,
          packSize: m.packSize,
          unitPrice: (m.unitCost * 0.96).toFixed(2),
          currencyCode,
          reliabilityScore: (93 + (i % 6)).toFixed(2),
        };
      })
    );

    // 4. Insert Route Estimates (full directed graph among 12 facilities = 132 routes)
    const routeRows: Array<typeof routeEstimates.$inferInsert> = [];
    for (const origin of insertedFacilities) {
      for (const dest of insertedFacilities) {
        if (origin.id === dest.id) continue;
        const est = computeSimulatedRoute(
          { latitude: origin.latitude, longitude: origin.longitude },
          { latitude: dest.latitude, longitude: dest.longitude }
        );
        routeRows.push({
          originFacilityId: origin.id,
          destinationFacilityId: dest.id,
          distanceKm: est.distanceKm.toFixed(2),
          estimatedDurationMinutes: est.estimatedDurationMinutes,
          source: est.source,
        });
      }
    }
    await tx.insert(routeEstimates).values(routeRows);

    // 5. Build batches & 90-day consumption records
    const batchRows: Array<typeof inventoryBatches.$inferInsert> = [];
    const consumptionRows: Array<typeof consumptionRecords.$inferInsert> = [];

    const add90dPattern = (
      facilityId: number,
      medicineId: number,
      dailyPattern: number[],
      days = 90
    ) => {
      for (let offset = days - 1; offset >= 0; offset--) {
        const date = addDaysToIsoDate(referenceDate, -offset);
        const idx = days - 1 - offset;
        consumptionRows.push({
          facilityId,
          medicineId,
          consumptionDate: date,
          quantityConsumed: dailyPattern[idx % dailyPattern.length] ?? 0,
        });
      }
    };

    const facA = facByCode.get("FAC-A")!;
    const facB = facByCode.get("FAC-B")!;
    const facC = facByCode.get("FAC-C")!;
    const facK = facByCode.get("FAC-K")!;
    const medX = medBySku.get("MED-X")!;
    const medY = medBySku.get("MED-Y")!;
    const medZ = medBySku.get("MED-Z")!;

    // ---- Exact Challenge Example: Medicine X ----
    // Facility A = 5 units, ~1.25 units/day -> ~4 days coverage
    batchRows.push({
      batchNumber: "BX-A-001",
      facilityId: facA.id,
      medicineId: medX.id,
      strength: medX.strength,
      formulation: medX.formulation,
      storageRequirement: medX.storageRequirement,
      onHandQuantity: 5,
      reservedQuantity: 0,
      confirmedIncomingQuantity: 0,
      expiryDate: addDaysToIsoDate(referenceDate, 45),
    });
    add90dPattern(facA.id, medX.id, [1, 1, 1, 2]);

    // Facility B = 100 units (30 approaching expiry in 18d + 70 standard 120d)
    batchRows.push(
      {
        batchNumber: "BX-B-EXP18",
        facilityId: facB.id,
        medicineId: medX.id,
        strength: medX.strength,
        formulation: medX.formulation,
        storageRequirement: medX.storageRequirement,
        onHandQuantity: 30,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 18),
      },
      {
        batchNumber: "BX-B-STD120",
        facilityId: facB.id,
        medicineId: medX.id,
        strength: medX.strength,
        formulation: medX.formulation,
        storageRequirement: medX.storageRequirement,
        onHandQuantity: 70,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 120),
      }
    );
    add90dPattern(facB.id, medX.id, [1, 2, 1, 2]); // 1.5/day -> 14d reserve = 21 -> 79 surplus

    // Facility C = 20 units
    batchRows.push({
      batchNumber: "BX-C-001",
      facilityId: facC.id,
      medicineId: medX.id,
      strength: medX.strength,
      formulation: medX.formulation,
      storageRequirement: medX.storageRequirement,
      onHandQuantity: 20,
      reservedQuantity: 0,
      confirmedIncomingQuantity: 0,
      expiryDate: addDaysToIsoDate(referenceDate, 65),
    });
    add90dPattern(facC.id, medX.id, [2, 2, 1, 2]);

    // ---- Exact Challenge Example: Medicine Y ----
    // A = 80, B = 10, C = 15
    batchRows.push(
      {
        batchNumber: "BY-A-001",
        facilityId: facA.id,
        medicineId: medY.id,
        strength: medY.strength,
        formulation: medY.formulation,
        storageRequirement: medY.storageRequirement,
        onHandQuantity: 80,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 90),
      },
      {
        batchNumber: "BY-B-001",
        facilityId: facB.id,
        medicineId: medY.id,
        strength: medY.strength,
        formulation: medY.formulation,
        storageRequirement: medY.storageRequirement,
        onHandQuantity: 10,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 55),
      },
      {
        batchNumber: "BY-C-001",
        facilityId: facC.id,
        medicineId: medY.id,
        strength: medY.strength,
        formulation: medY.formulation,
        storageRequirement: medY.storageRequirement,
        onHandQuantity: 15,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 70),
      }
    );
    add90dPattern(facA.id, medY.id, [2, 2, 1, 2]);
    add90dPattern(facB.id, medY.id, [2, 3, 2, 3]); // B has 4 days coverage -> shortage!
    add90dPattern(facC.id, medY.id, [1, 2, 1, 1]);

    // ---- Exact Challenge Example: Medicine Z ----
    // A = 20, B = 15, C = 120
    batchRows.push(
      {
        batchNumber: "BZ-A-001",
        facilityId: facA.id,
        medicineId: medZ.id,
        strength: medZ.strength,
        formulation: medZ.formulation,
        storageRequirement: medZ.storageRequirement,
        onHandQuantity: 20,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 75),
      },
      {
        batchNumber: "BZ-B-001",
        facilityId: facB.id,
        medicineId: medZ.id,
        strength: medZ.strength,
        formulation: medZ.formulation,
        storageRequirement: medZ.storageRequirement,
        onHandQuantity: 15,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 80),
      },
      {
        batchNumber: "BZ-C-EXP22",
        facilityId: facC.id,
        medicineId: medZ.id,
        strength: medZ.strength,
        formulation: medZ.formulation,
        storageRequirement: medZ.storageRequirement,
        onHandQuantity: 40,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 22),
      },
      {
        batchNumber: "BZ-C-STD110",
        facilityId: facC.id,
        medicineId: medZ.id,
        strength: medZ.strength,
        formulation: medZ.formulation,
        storageRequirement: medZ.storageRequirement,
        onHandQuantity: 80,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: addDaysToIsoDate(referenceDate, 110),
      }
    );
    add90dPattern(facA.id, medZ.id, [2, 1, 2, 1]);
    add90dPattern(facB.id, medZ.id, [3, 3, 4, 3]); // B needs Z -> C has 120!
    add90dPattern(facC.id, medZ.id, [2, 2, 2, 1]);

    // Rural cold-chain incompatibility demo edge: FAC-K needs MED-X (lacks cold chain!)
    batchRows.push({
      batchNumber: "BX-K-ICEBOX",
      facilityId: facK.id,
      medicineId: medX.id,
      strength: medX.strength,
      formulation: medX.formulation,
      storageRequirement: medX.storageRequirement,
      onHandQuantity: 3,
      reservedQuantity: 0,
      confirmedIncomingQuantity: 0,
      expiryDate: addDaysToIsoDate(referenceDate, 14),
    });
    add90dPattern(facK.id, medX.id, [1, 0, 1, 1]);

    // ---- Remaining 45 medicines across 12 facilities ----
    populateRemainingSeedPairs({
      insertedMedicines,
      insertedFacilities,
      referenceDate,
      rand,
      batchRows,
      add90dPattern,
    });

    const insertedBatches = await tx
      .insert(inventoryBatches)
      .values(batchRows)
      .returning();

    // Batch-insert consumption records in chunks of 5000 for speed
    for (let i = 0; i < consumptionRows.length; i += 5000) {
      await tx.insert(consumptionRecords).values(consumptionRows.slice(i, i + 5000));
    }

    // 6. Record initial demo_seed movements in append-only inventory_movements ledger
    const movementRows: Array<typeof inventoryMovements.$inferInsert> =
      insertedBatches.map((b) => ({
        batchId: b.id,
        facilityId: b.facilityId,
        medicineId: b.medicineId,
        movementType: "demo_seed",
        quantityDelta: b.onHandQuantity,
        reservedDelta: b.reservedQuantity,
        incomingDelta: b.confirmedIncomingQuantity,
        onHandAfter: b.onHandQuantity,
        reservedAfter: b.reservedQuantity,
        usableAfter: computeUsableQuantity(
          b.onHandQuantity,
          b.reservedQuantity
        ),
        referenceType: "DEMO_SEED",
        referenceId: "INITIAL_SYNTHETIC_DATASET",
        actorUserId: options?.actorUserId ?? null,
        note: "Initial deterministic synthetic inventory seed.",
      }));
    await tx.insert(inventoryMovements).values(movementRows);

    // 7. Run deterministic intelligence pipeline
    const summary = await recomputeSupplyIntelligence(tx, {
      referenceDate,
      resetProposals: true,
    });

    // 8. Append audit record
    await tx.insert(auditLogs).values({
      entityType: "SYSTEM_DEMO_DATA",
      entityId: "SYNTHETIC_DATASET_V1",
      action: options?.actorUserId ? "DEMO_RESET" : "DEMO_SEED",
      actorUserId: options?.actorUserId ?? null,
      actorRole: options?.actorUserId ? "ADMIN" : null,
      reason:
        options?.reason ??
        "Deterministic synthetic healthcare supply dataset initialized.",
      previousState: null,
      newState: {
        facilitiesCount: insertedFacilities.length,
        medicinesCount: insertedMedicines.length,
        batchesCount: insertedBatches.length,
        consumptionRecordsCount: consumptionRows.length,
        stockoutPredictionsCount: summary.stockoutCount,
        transferProposalsCount: summary.newProposalsCount,
        procurementCount: summary.procurementCount,
      },
    });

    return {
      facilitiesCount: insertedFacilities.length,
      medicinesCount: insertedMedicines.length,
      batchesCount: insertedBatches.length,
      consumptionRecordsCount: consumptionRows.length,
      routesCount: routeRows.length,
      stockoutPredictionsCount: summary.stockoutCount,
      transferProposalsCount: summary.newProposalsCount,
      procurementCount: summary.procurementCount,
    };
  });
}
