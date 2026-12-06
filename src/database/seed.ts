import { sql } from "drizzle-orm";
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
import { addDaysToIsoDate } from "@/forecasting/engine";
import { hashPassword } from "@/lib/auth";
import { getDefaultCurrencyCode } from "@/lib/currency";
import { computeUsableQuantity } from "@/lib/inventory";
import {
  getTodayIsoDate,
  recomputeSupplyIntelligence,
} from "@/services/pipeline";
import { computeSimulatedRoute } from "@/services/routes";

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FACILITY_TEMPLATES = [
  { code: "FAC-A", name: "Facility A — Metro General Hospital", region: "Mumbai Metro", facilityType: "Tertiary Hospital", latitude: 19.076, longitude: 72.8777, hasColdChain: true, storageCapacityUnits: 12000, contactRole: "Chief Hospital Pharmacist" },
  { code: "FAC-B", name: "Facility B — Regional Medical Depot", region: "Pune Hub", facilityType: "Regional Cold Depot", latitude: 18.5204, longitude: 73.8567, hasColdChain: true, storageCapacityUnits: 25000, contactRole: "Depot Logistics Director" },
  { code: "FAC-C", name: "Facility C — District Care Center", region: "Thane District", facilityType: "District Hospital", latitude: 19.2183, longitude: 72.9781, hasColdChain: true, storageCapacityUnits: 10000, contactRole: "District Pharmacy Lead" },
  { code: "FAC-D", name: "Facility D — Nashik Civil Hospital", region: "North Maharashtra", facilityType: "Civil Hospital", latitude: 19.9975, longitude: 73.7898, hasColdChain: true, storageCapacityUnits: 9000, contactRole: "Inventory Supervisor" },
  { code: "FAC-E", name: "Facility E — Nagpur Central Hub", region: "Vidarbha", facilityType: "Regional Medical Hub", latitude: 21.1458, longitude: 79.0882, hasColdChain: true, storageCapacityUnits: 22000, contactRole: "Regional Supply Manager" },
  { code: "FAC-F", name: "Facility F — Aurangabad Medical Center", region: "Marathwada", facilityType: "Tertiary Hospital", latitude: 19.8762, longitude: 75.3433, hasColdChain: true, storageCapacityUnits: 11000, contactRole: "Pharmacy Coordinator" },
  { code: "FAC-G", name: "Facility G — Kolhapur District Hospital", region: "Western Ghat", facilityType: "District Hospital", latitude: 16.705, longitude: 74.2433, hasColdChain: true, storageCapacityUnits: 8500, contactRole: "Store Officer" },
  { code: "FAC-H", name: "Facility H — Solapur Community Hospital", region: "Southern Corridor", facilityType: "Community Hospital", latitude: 17.6599, longitude: 75.9064, hasColdChain: true, storageCapacityUnits: 7500, contactRole: "Pharmacy Lead" },
  { code: "FAC-I", name: "Facility I — Surat Coastal Referral", region: "South Gujarat", facilityType: "Referral Hospital", latitude: 21.1702, longitude: 72.8311, hasColdChain: true, storageCapacityUnits: 14000, contactRole: "Supply Chain Lead" },
  { code: "FAC-J", name: "Facility J — Vadodara Pharmacy Depot", region: "Central Gujarat", facilityType: "Regional Depot", latitude: 22.3072, longitude: 73.1812, hasColdChain: true, storageCapacityUnits: 18000, contactRole: "Depot Controller" },
  { code: "FAC-K", name: "Facility K — Ratnagiri Rural PHC", region: "Konkan Coast", facilityType: "Primary Health Center", latitude: 16.9902, longitude: 73.312, hasColdChain: false, storageCapacityUnits: 3000, contactRole: "PHC Medical Officer" },
  { code: "FAC-L", name: "Facility L — Satara Sub-District Clinic", region: "Western Maharashtra", facilityType: "Sub-District Clinic", latitude: 17.6805, longitude: 74.0183, hasColdChain: true, storageCapacityUnits: 5000, contactRole: "Clinic Pharmacist" },
] as const;

type Formulation = "tablet" | "capsule" | "vial" | "ampoule" | "syrup" | "inhaler" | "infusion_bag";
type StorageReq = "ambient" | "refrigerated_2_8c" | "frozen_neg20c";

interface MedicineSeedTemplate {
  sku: string;
  name: string;
  genericName: string;
  strength: string;
  formulation: Formulation;
  storageRequirement: StorageReq;
  unitCost: number;
  isCriticalEssential: boolean;
  defaultSafetyDays: number;
  leadTimeDays: number;
  moq: number;
  packSize: number;
}

const CORE_MEDICINES: MedicineSeedTemplate[] = [
  { sku: "MED-X", name: "Medicine X (Ceftriaxone Sodium)", genericName: "Ceftriaxone", strength: "1g", formulation: "vial", storageRequirement: "refrigerated_2_8c", unitCost: 145, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 6, moq: 20, packSize: 10 },
  { sku: "MED-Y", name: "Medicine Y (Amoxicillin Clavulanate)", genericName: "Amoxicillin/Clavulanate", strength: "625mg", formulation: "tablet", storageRequirement: "ambient", unitCost: 28.5, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 5, moq: 40, packSize: 10 },
  { sku: "MED-Z", name: "Medicine Z (Human Insulin Regular)", genericName: "Insulin Human", strength: "100IU/ml", formulation: "vial", storageRequirement: "refrigerated_2_8c", unitCost: 320, isCriticalEssential: true, defaultSafetyDays: 10, leadTimeDays: 7, moq: 20, packSize: 5 },
  { sku: "MED-004", name: "Paracetamol IV Infusion", genericName: "Paracetamol", strength: "1000mg/100ml", formulation: "infusion_bag", storageRequirement: "ambient", unitCost: 95, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 4, moq: 30, packSize: 10 },
  { sku: "MED-005", name: "Epinephrine Emergency Ampoule", genericName: "Epinephrine", strength: "1mg/ml", formulation: "ampoule", storageRequirement: "ambient", unitCost: 42, isCriticalEssential: true, defaultSafetyDays: 10, leadTimeDays: 5, moq: 25, packSize: 5 },
  { sku: "MED-006", name: "Oxytocin Cold-Chain Ampoule", genericName: "Oxytocin", strength: "10IU/ml", formulation: "ampoule", storageRequirement: "refrigerated_2_8c", unitCost: 36, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 6, moq: 30, packSize: 10 },
  { sku: "MED-007", name: "Salbutamol Metered Inhaler", genericName: "Salbutamol", strength: "100mcg", formulation: "inhaler", storageRequirement: "ambient", unitCost: 165, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 5, moq: 20, packSize: 10 },
  { sku: "MED-008", name: "Heparin Sodium Vial", genericName: "Heparin", strength: "5000IU/ml", formulation: "vial", storageRequirement: "refrigerated_2_8c", unitCost: 210, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 6, moq: 20, packSize: 5 },
  { sku: "MED-009", name: "Azithromycin Oral Tablet", genericName: "Azithromycin", strength: "500mg", formulation: "tablet", storageRequirement: "ambient", unitCost: 22, isCriticalEssential: true, defaultSafetyDays: 7, leadTimeDays: 4, moq: 50, packSize: 10 },
  { sku: "MED-010", name: "Metformin Extended Release", genericName: "Metformin", strength: "500mg", formulation: "tablet", storageRequirement: "ambient", unitCost: 6.5, isCriticalEssential: true, defaultSafetyDays: 10, leadTimeDays: 4, moq: 100, packSize: 20 },
];

const EXTRA_MEDICINE_NAMES: Array<{
  name: string;
  generic: string;
  strength: string;
  formulation: Formulation;
  storage: StorageReq;
  cost: number;
}> = [
  { name: "Amlodipine Besylate", generic: "Amlodipine", strength: "5mg", formulation: "tablet", storage: "ambient", cost: 4.5 },
  { name: "Atorvastatin Calcium", generic: "Atorvastatin", strength: "20mg", formulation: "tablet", storage: "ambient", cost: 11 },
  { name: "Omeprazole Delayed Release", generic: "Omeprazole", strength: "20mg", formulation: "capsule", storage: "ambient", cost: 7.5 },
  { name: "Doxycycline Hyclate", generic: "Doxycycline", strength: "100mg", formulation: "capsule", storage: "ambient", cost: 9 },
  { name: "Ciprofloxacin IV", generic: "Ciprofloxacin", strength: "200mg/100ml", formulation: "infusion_bag", storage: "ambient", cost: 78 },
  { name: "Vancomycin Hydrochloride", generic: "Vancomycin", strength: "500mg", formulation: "vial", storage: "refrigerated_2_8c", cost: 340 },
  { name: "Meropenem Trihydrate", generic: "Meropenem", strength: "1g", formulation: "vial", storage: "ambient", cost: 490 },
  { name: "Piperacillin Tazobactam", generic: "Piperacillin/Tazobactam", strength: "4.5g", formulation: "vial", storage: "ambient", cost: 310 },
  { name: "Ringer Lactate Solution", generic: "Compound Sodium Lactate", strength: "500ml", formulation: "infusion_bag", storage: "ambient", cost: 52 },
  { name: "Normal Saline 0.9%", generic: "Sodium Chloride", strength: "500ml", formulation: "infusion_bag", storage: "ambient", cost: 44 },
  { name: "Atropine Sulfate", generic: "Atropine", strength: "0.6mg/ml", formulation: "ampoule", storage: "ambient", cost: 26 },
  { name: "Furosemide Injection", generic: "Furosemide", strength: "20mg/2ml", formulation: "ampoule", storage: "ambient", cost: 18 },
  { name: "Dexamethasone Phosphate", generic: "Dexamethasone", strength: "4mg/ml", formulation: "ampoule", storage: "ambient", cost: 21 },
  { name: "Ondansetron Hydrochloride", generic: "Ondansetron", strength: "4mg/2ml", formulation: "ampoule", storage: "ambient", cost: 24 },
  { name: "Budesonide Respules", generic: "Budesonide", strength: "0.5mg/2ml", formulation: "inhaler", storage: "ambient", cost: 140 },
  { name: "Artemether Lumefantrine", generic: "Artemether/Lumefantrine", strength: "20/120mg", formulation: "tablet", storage: "ambient", cost: 48 },
  { name: "Oseltamivir Phosphate", generic: "Oseltamivir", strength: "75mg", formulation: "capsule", storage: "ambient", cost: 68 },
  { name: "Oral Rehydration Salts", generic: "ORS WHO Formula", strength: "20.5g", formulation: "syrup", storage: "ambient", cost: 19 },
  { name: "Pediatric Amoxicillin Suspension", generic: "Amoxicillin", strength: "250mg/5ml", formulation: "syrup", storage: "refrigerated_2_8c", cost: 64 },
  { sku: undefined as never, name: "Tetanus Toxoid Vaccine", generic: "Tetanus Toxoid", strength: "0.5ml", formulation: "vial", storage: "refrigerated_2_8c", cost: 55 } as never,
  { name: "Rabies Vaccine Purified", generic: "Rabies Antigen", strength: "2.5IU", formulation: "vial", storage: "refrigerated_2_8c", cost: 390 },
  { name: "Hepatitis B Vaccine", generic: "HBsAg Recombinant", strength: "20mcg/ml", formulation: "vial", storage: "refrigerated_2_8c", cost: 185 },
  { name: "Enoxaparin Prefilled", generic: "Enoxaparin", strength: "40mg/0.4ml", formulation: "ampoule", storage: "ambient", cost: 410 },
  { name: "Norepinephrine Bitartrate", generic: "Norepinephrine", strength: "4mg/2ml", formulation: "ampoule", storage: "ambient", cost: 195 },
  { name: "Dopamine Hydrochloride", generic: "Dopamine", strength: "200mg/5ml", formulation: "ampoule", storage: "ambient", cost: 72 },
  { name: "Magnesium Sulfate", generic: "Magnesium Sulfate", strength: "50% w/v", formulation: "ampoule", storage: "ambient", cost: 32 },
  { name: "Tranexamic Acid", generic: "Tranexamic Acid", strength: "500mg/5ml", formulation: "ampoule", storage: "ambient", cost: 68 },
  { name: "Phenytoin Sodium", generic: "Phenytoin", strength: "100mg/2ml", formulation: "ampoule", storage: "ambient", cost: 58 },
  { name: "Levetiracetam Oral", generic: "Levetiracetam", strength: "500mg", formulation: "tablet", storage: "ambient", cost: 29 },
  { name: "Losartan Potassium", generic: "Losartan", strength: "50mg", formulation: "tablet", storage: "ambient", cost: 8.5 },
  { name: "Clopidogrel Bisulfate", generic: "Clopidogrel", strength: "75mg", formulation: "tablet", storage: "ambient", cost: 14 },
  { name: "Aspirin Enteric Coated", generic: "Acetylsalicylic Acid", strength: "75mg", formulation: "tablet", storage: "ambient", cost: 3.5 },
  { name: "Pantoprazole IV", generic: "Pantoprazole", strength: "40mg", formulation: "vial", storage: "ambient", cost: 62 },
  { name: "Metronidazole IV", generic: "Metronidazole", strength: "500mg/100ml", formulation: "infusion_bag", storage: "ambient", cost: 49 },
  { name: "Fluconazole IV", generic: "Fluconazole", strength: "200mg/100ml", formulation: "infusion_bag", storage: "ambient", cost: 115 },
  { name: "Zinc Sulfate Pediatric", generic: "Zinc Sulfate", strength: "20mg", formulation: "tablet", storage: "ambient", cost: 5 },
  { name: "Ferrous Sulfate Folic Acid", generic: "Iron/Folic Acid", strength: "100mg/0.5mg", formulation: "tablet", storage: "ambient", cost: 4 },
  { name: "Vitamin K1 Phytomenadione", generic: "Phytomenadione", strength: "1mg/0.5ml", formulation: "ampoule", storage: "refrigerated_2_8c", cost: 48 },
];

function buildAll48Medicines(): MedicineSeedTemplate[] {
  const list: MedicineSeedTemplate[] = [...CORE_MEDICINES];
  EXTRA_MEDICINE_NAMES.forEach((item, idx) => {
    const num = idx + 11;
    list.push({
      sku: `MED-${String(num).padStart(3, "0")}`,
      name: item.name,
      genericName: item.generic,
      strength: item.strength,
      formulation: item.formulation,
      storageRequirement: item.storage,
      unitCost: item.cost,
      isCriticalEssential: num <= 35,
      defaultSafetyDays: item.storage === "refrigerated_2_8c" ? 8 : 7,
      leadTimeDays: 3 + (num % 7),
      moq: 20 + (num % 4) * 10,
      packSize: num % 2 === 0 ? 10 : 5,
    });
  });
  return list.slice(0, 48);
}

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

  const adminPass = process.env.DEMO_ADMIN_PASSWORD ?? "MedRelayAdmin!2026";
  const analystPass =
    process.env.DEMO_ANALYST_PASSWORD ?? "MedRelayAnalyst!2026";
  const [adminHash, analystHash] = await Promise.all([
    hashPassword(adminPass),
    hashPassword(analystPass),
  ]);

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

    // Upsert demo users (ADMIN & ANALYST)
    const existingUsers = await tx.select().from(users);
    if (existingUsers.length === 0) {
      await tx.insert(users).values([
        {
          email: "admin@medrelay.local",
          fullName: "Dr. Meera Nair (Supply Admin)",
          passwordHash: adminHash,
          role: "ADMIN",
          isActive: true,
        },
        {
          email: "analyst@medrelay.local",
          fullName: "Rohan Verma (Supply Analyst)",
          passwordHash: analystHash,
          role: "ANALYST",
          isActive: true,
        },
      ]);
    }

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
    for (let mIdx = 3; mIdx < insertedMedicines.length; mIdx++) {
      const med = insertedMedicines[mIdx]!;
      // Assign 4 facilities per medicine deterministically so all 12 facilities & 48 medicines are populated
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
        // role 0 = shortage/watch, role 1 = healthy/surplus, role 2 = near-expiry surplus, role 3 = balanced
        const baseDemand = 1 + Math.floor(rand() * 5);
        const onHand =
          role === 0
            ? Math.max(3, baseDemand * (3 + (mIdx % 3)))
            : role === 1
              ? baseDemand * 38 + 20
              : role === 2
                ? baseDemand * 28 + 15
                : baseDemand * 16;
        const reserved = role === 1 ? Math.min(5, Math.floor(onHand * 0.05)) : 0;
        const incoming = role === 0 && mIdx % 4 === 0 ? 15 : 0;

        // Edge cases for zero demand and short history on specific SKUs
        if (mIdx === 46 && role === 3) {
          add90dPattern(fac.id, med.id, [0]); // Zero-consumption SKU
        } else if (mIdx === 47 && role === 0) {
          add90dPattern(fac.id, med.id, [2, 3, 2, 1, 2], 5); // Short 5-day history
        } else {
          const pattern = [
            baseDemand,
            Math.max(0, baseDemand - 1),
            baseDemand + (rand() > 0.65 ? 1 : 0),
            baseDemand,
          ];
          add90dPattern(fac.id, med.id, pattern);
        }

        const expDays =
          role === 2
            ? 6 + (mIdx % 18) // Mix of <=7d and <=30d near-expiry batches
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
