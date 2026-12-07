export type Formulation =
  | "tablet"
  | "capsule"
  | "vial"
  | "ampoule"
  | "syrup"
  | "inhaler"
  | "infusion_bag";

export type StorageReq = "ambient" | "refrigerated_2_8c" | "frozen_neg20c";

export interface MedicineSeedTemplate {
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

export function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FACILITY_TEMPLATES = [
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
  { name: "Tetanus Toxoid Vaccine", generic: "Tetanus Toxoid", strength: "0.5ml", formulation: "vial", storage: "refrigerated_2_8c", cost: 55 },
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

export function buildAll48Medicines(): MedicineSeedTemplate[] {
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
