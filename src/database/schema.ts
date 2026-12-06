import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// ============================================================================
// Enums
// ============================================================================

export const userRoleEnum = pgEnum("user_role", ["ADMIN", "ANALYST"]);

export const storageRequirementEnum = pgEnum("storage_requirement", [
  "ambient",
  "refrigerated_2_8c",
  "frozen_neg20c",
]);

export const formulationEnum = pgEnum("formulation", [
  "tablet",
  "capsule",
  "vial",
  "ampoule",
  "syrup",
  "inhaler",
  "infusion_bag",
]);

export const riskLevelEnum = pgEnum("risk_level", [
  "critical",
  "high",
  "moderate",
  "low",
]);

export const dataConfidenceEnum = pgEnum("data_confidence", [
  "high",
  "medium",
  "low",
]);

export const expiryWindowEnum = pgEnum("expiry_window", ["7d", "30d", "safe"]);

export const routeSourceEnum = pgEnum("route_source", [
  "google_routes_api",
  "simulated_fallback",
]);

export const transferStatusEnum = pgEnum("transfer_status", [
  "pending",
  "approved",
  "modified",
  "rejected",
]);

export const procurementUrgencyEnum = pgEnum("procurement_urgency", [
  "immediate",
  "urgent",
  "planned",
  "none",
]);

export const procurementStatusEnum = pgEnum("procurement_status", [
  "recommended",
  "draft_generated",
]);

export const inventoryMovementTypeEnum = pgEnum("inventory_movement_type", [
  "demo_seed",
  "receipt",
  "consumption",
  "reservation",
  "release_reservation",
  "transfer_out",
  "transfer_in",
  "adjustment",
]);

// ============================================================================
// 1 & 2. Authentication & Session Tables (Server-Side RBAC)
// ============================================================================

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRoleEnum("role").notNull().default("ANALYST"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("uq_users_email").on(t.email)]
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_sessions_token_hash").on(t.tokenHash),
    index("idx_sessions_user_id").on(t.userId),
    index("idx_sessions_expires_at").on(t.expiresAt),
  ]
);

// ============================================================================
// 3-5. Core Master Data: Facilities, Medicines, Suppliers
// ============================================================================

export const facilities = pgTable(
  "facilities",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    region: text("region").notNull(),
    facilityType: text("facility_type").notNull(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    hasColdChain: boolean("has_cold_chain").notNull().default(true),
    storageCapacityUnits: integer("storage_capacity_units").notNull(),
    contactRole: text("contact_role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_facilities_code").on(t.code),
    index("idx_facilities_region").on(t.region),
    check("chk_facilities_capacity_non_neg", sql`${t.storageCapacityUnits} >= 0`),
  ]
);

export const medicines = pgTable(
  "medicines",
  {
    id: serial("id").primaryKey(),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    genericName: text("generic_name").notNull(),
    strength: text("strength").notNull(),
    formulation: formulationEnum("formulation").notNull(),
    storageRequirement: storageRequirementEnum("storage_requirement")
      .notNull()
      .default("ambient"),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(),
    currencyCode: text("currency_code").notNull().default("INR"),
    isCriticalEssential: boolean("is_critical_essential")
      .notNull()
      .default(true),
    defaultSafetyDays: integer("default_safety_days").notNull().default(7),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_medicines_sku").on(t.sku),
    index("idx_medicines_name").on(t.name),
    check("chk_medicines_unit_cost_non_neg", sql`${t.unitCost} >= 0`),
    check("chk_medicines_safety_days_pos", sql`${t.defaultSafetyDays} > 0`),
  ]
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    leadTimeDays: integer("lead_time_days").notNull(),
    minOrderQuantity: integer("min_order_quantity").notNull(),
    packSize: integer("pack_size").notNull(),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
    currencyCode: text("currency_code").notNull().default("INR"),
    reliabilityScore: numeric("reliability_score", {
      precision: 5,
      scale: 2,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_suppliers_code").on(t.code),
    index("idx_suppliers_medicine_id").on(t.medicineId),
    check("chk_suppliers_lead_time_pos", sql`${t.leadTimeDays} > 0`),
    check("chk_suppliers_moq_pos", sql`${t.minOrderQuantity} > 0`),
    check("chk_suppliers_pack_size_pos", sql`${t.packSize} > 0`),
    check("chk_suppliers_unit_price_non_neg", sql`${t.unitPrice} >= 0`),
  ]
);

// ============================================================================
// 6-8. Batch Inventory, Append-Only Movement Ledger & Historical Consumption
// ============================================================================

export const inventoryBatches = pgTable(
  "inventory_batches",
  {
    id: serial("id").primaryKey(),
    batchNumber: text("batch_number").notNull(),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    originBatchId: integer("origin_batch_id"),
    strength: text("strength").notNull(),
    formulation: formulationEnum("formulation").notNull(),
    storageRequirement: storageRequirementEnum("storage_requirement").notNull(),
    onHandQuantity: integer("on_hand_quantity").notNull().default(0),
    reservedQuantity: integer("reserved_quantity").notNull().default(0),
    confirmedIncomingQuantity: integer("confirmed_incoming_quantity")
      .notNull()
      .default(0),
    expiryDate: date("expiry_date").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_batches_facility_medicine_batch").on(
      t.facilityId,
      t.medicineId,
      t.batchNumber
    ),
    index("idx_batches_facility_medicine").on(t.facilityId, t.medicineId),
    index("idx_batches_expiry_date").on(t.expiryDate),
    check("chk_batches_on_hand_non_neg", sql`${t.onHandQuantity} >= 0`),
    check("chk_batches_reserved_non_neg", sql`${t.reservedQuantity} >= 0`),
    check(
      "chk_batches_incoming_non_neg",
      sql`${t.confirmedIncomingQuantity} >= 0`
    ),
    check(
      "chk_batches_reserved_lte_on_hand",
      sql`${t.reservedQuantity} <= ${t.onHandQuantity}`
    ),
  ]
);

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: serial("id").primaryKey(),
    batchId: integer("batch_id")
      .notNull()
      .references(() => inventoryBatches.id, { onDelete: "cascade" }),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    movementType: inventoryMovementTypeEnum("movement_type").notNull(),
    quantityDelta: integer("quantity_delta").notNull(),
    reservedDelta: integer("reserved_delta").notNull().default(0),
    incomingDelta: integer("incoming_delta").notNull().default(0),
    onHandAfter: integer("on_hand_after").notNull(),
    reservedAfter: integer("reserved_after").notNull(),
    usableAfter: integer("usable_after").notNull(),
    referenceType: text("reference_type"),
    referenceId: text("reference_id"),
    actorUserId: integer("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_movements_batch_created").on(t.batchId, t.createdAt),
    index("idx_movements_facility_medicine_created").on(
      t.facilityId,
      t.medicineId,
      t.createdAt
    ),
    check("chk_movements_on_hand_after_non_neg", sql`${t.onHandAfter} >= 0`),
    check("chk_movements_reserved_after_non_neg", sql`${t.reservedAfter} >= 0`),
    check("chk_movements_usable_after_non_neg", sql`${t.usableAfter} >= 0`),
    check(
      "chk_movements_reserved_lte_on_hand",
      sql`${t.reservedAfter} <= ${t.onHandAfter}`
    ),
  ]
);

export const consumptionRecords = pgTable(
  "consumption_records",
  {
    id: serial("id").primaryKey(),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    consumptionDate: date("consumption_date").notNull(),
    quantityConsumed: integer("quantity_consumed").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_consumption_facility_medicine_date").on(
      t.facilityId,
      t.medicineId,
      t.consumptionDate
    ),
    index("idx_consumption_date").on(t.consumptionDate),
    check("chk_consumption_qty_non_neg", sql`${t.quantityConsumed} >= 0`),
  ]
);

// ============================================================================
// 9-11. Routes, Stockout Predictions & Expiry Predictions
// ============================================================================

export const routeEstimates = pgTable(
  "route_estimates",
  {
    id: serial("id").primaryKey(),
    originFacilityId: integer("origin_facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    destinationFacilityId: integer("destination_facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    distanceKm: numeric("distance_km", { precision: 10, scale: 2 }).notNull(),
    estimatedDurationMinutes: integer("estimated_duration_minutes").notNull(),
    source: routeSourceEnum("source").notNull().default("simulated_fallback"),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_route_origin_destination").on(
      t.originFacilityId,
      t.destinationFacilityId
    ),
    check(
      "chk_route_distinct_facilities",
      sql`${t.originFacilityId} <> ${t.destinationFacilityId}`
    ),
    check("chk_route_distance_non_neg", sql`${t.distanceKm} >= 0`),
    check(
      "chk_route_duration_non_neg",
      sql`${t.estimatedDurationMinutes} >= 0`
    ),
  ]
);

export const stockoutPredictions = pgTable(
  "stockout_predictions",
  {
    id: serial("id").primaryKey(),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    avg7dDemand: numeric("avg_7d_demand", { precision: 12, scale: 4 }).notNull(),
    avg28dDemand: numeric("avg_28d_demand", {
      precision: 12,
      scale: 4,
    }).notNull(),
    forecastDailyDemand: numeric("forecast_daily_demand", {
      precision: 12,
      scale: 4,
    }).notNull(),
    demandStdDev: numeric("demand_std_dev", { precision: 12, scale: 4 })
      .notNull()
      .default("0"),
    demandVariabilityCv: numeric("demand_variability_cv", {
      precision: 12,
      scale: 4,
    })
      .notNull()
      .default("0"),
    dataCompleteness: numeric("data_completeness", {
      precision: 5,
      scale: 4,
    })
      .notNull()
      .default("0"),
    observationCount: integer("observation_count").notNull().default(0),
    usableInventory: integer("usable_inventory").notNull(),
    daysOfCoverage: numeric("days_of_coverage", { precision: 10, scale: 2 }),
    projectedStockoutDate: date("projected_stockout_date"),
    reorderPoint: integer("reorder_point").notNull(),
    safetyStockUnits: integer("safety_stock_units").notNull(),
    riskLevel: riskLevelEnum("risk_level").notNull(),
    dataConfidence: dataConfidenceEnum("data_confidence").notNull(),
    explanationFactors: jsonb("explanation_factors").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_stockout_facility_medicine").on(t.facilityId, t.medicineId),
    index("idx_stockout_risk_level").on(t.riskLevel),
    index("idx_stockout_projected_date").on(t.projectedStockoutDate),
    check("chk_stockout_usable_non_neg", sql`${t.usableInventory} >= 0`),
    check("chk_stockout_reorder_non_neg", sql`${t.reorderPoint} >= 0`),
    check("chk_stockout_safety_non_neg", sql`${t.safetyStockUnits} >= 0`),
    check("chk_stockout_obs_non_neg", sql`${t.observationCount} >= 0`),
  ]
);

export const expiryPredictions = pgTable(
  "expiry_predictions",
  {
    id: serial("id").primaryKey(),
    batchId: integer("batch_id")
      .notNull()
      .references(() => inventoryBatches.id, { onDelete: "cascade" }),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    daysToExpiry: integer("days_to_expiry").notNull(),
    expectedConsumptionBeforeExpiry: integer(
      "expected_consumption_before_expiry"
    ).notNull(),
    expectedUnconsumedUnits: integer("expected_unconsumed_units").notNull(),
    potentialWastageValue: numeric("potential_wastage_value", {
      precision: 12,
      scale: 2,
    }).notNull(),
    currencyCode: text("currency_code").notNull().default("INR"),
    redistributionEligibleUnits: integer(
      "redistribution_eligible_units"
    ).notNull(),
    riskWindow: expiryWindowEnum("risk_window").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_expiry_batch_id").on(t.batchId),
    index("idx_expiry_risk_window").on(t.riskWindow),
    index("idx_expiry_facility_medicine").on(t.facilityId, t.medicineId),
    check(
      "chk_expiry_expected_consumed_non_neg",
      sql`${t.expectedConsumptionBeforeExpiry} >= 0`
    ),
    check(
      "chk_expiry_unconsumed_non_neg",
      sql`${t.expectedUnconsumedUnits} >= 0`
    ),
    check(
      "chk_expiry_wastage_val_non_neg",
      sql`${t.potentialWastageValue} >= 0`
    ),
    check(
      "chk_expiry_eligible_non_neg",
      sql`${t.redistributionEligibleUnits} >= 0`
    ),
  ]
);

// ============================================================================
// 12-15. Transfer Proposals, Allocations, Procurement & Immutable Audit Logs
// ============================================================================

export const transferProposals = pgTable(
  "transfer_proposals",
  {
    id: serial("id").primaryKey(),
    proposalCode: text("proposal_code").notNull(),
    sourceFacilityId: integer("source_facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    destinationFacilityId: integer("destination_facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    proposedQuantity: integer("proposed_quantity").notNull(),
    approvedQuantity: integer("approved_quantity"),
    status: transferStatusEnum("status").notNull().default("pending"),
    estimatedEtaMinutes: integer("estimated_eta_minutes").notNull(),
    destinationRiskBefore: riskLevelEnum("destination_risk_before").notNull(),
    sourceRemainingInventory: integer("source_remaining_inventory").notNull(),
    destinationCoverageAfterDays: numeric("destination_coverage_after_days", {
      precision: 10,
      scale: 2,
    }).notNull(),
    expiryRiskReductionUnits: integer("expiry_risk_reduction_units")
      .notNull()
      .default(0),
    priorityScore: numeric("priority_score", {
      precision: 10,
      scale: 4,
    }).notNull(),
    originalSnapshot: jsonb("original_snapshot").notNull(),
    rejectionOrDecisionReason: text("rejection_or_decision_reason"),
    idempotencyKey: text("idempotency_key"),
    decidedByUserId: integer("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_transfer_proposal_code").on(t.proposalCode),
    uniqueIndex("uq_transfer_idempotency_key").on(t.idempotencyKey),
    index("idx_transfer_status").on(t.status),
    index("idx_transfer_destination_medicine").on(
      t.destinationFacilityId,
      t.medicineId
    ),
    index("idx_transfer_source_medicine").on(t.sourceFacilityId, t.medicineId),
    check(
      "chk_transfer_distinct_facilities",
      sql`${t.sourceFacilityId} <> ${t.destinationFacilityId}`
    ),
    check("chk_transfer_proposed_qty_pos", sql`${t.proposedQuantity} > 0`),
    check(
      "chk_transfer_approved_qty_pos",
      sql`${t.approvedQuantity} IS NULL OR ${t.approvedQuantity} > 0`
    ),
    check("chk_transfer_eta_non_neg", sql`${t.estimatedEtaMinutes} >= 0`),
    check(
      "chk_transfer_source_remaining_non_neg",
      sql`${t.sourceRemainingInventory} >= 0`
    ),
    check(
      "chk_transfer_expiry_reduction_non_neg",
      sql`${t.expiryRiskReductionUnits} >= 0`
    ),
  ]
);

export const transferAllocations = pgTable(
  "transfer_allocations",
  {
    id: serial("id").primaryKey(),
    transferProposalId: integer("transfer_proposal_id")
      .notNull()
      .references(() => transferProposals.id, { onDelete: "cascade" }),
    batchId: integer("batch_id")
      .notNull()
      .references(() => inventoryBatches.id, { onDelete: "cascade" }),
    batchNumber: text("batch_number").notNull(),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    strength: text("strength").notNull(),
    formulation: formulationEnum("formulation").notNull(),
    storageRequirement: storageRequirementEnum("storage_requirement").notNull(),
    batchExpiryDate: date("batch_expiry_date").notNull(),
    allocatedQuantity: integer("allocated_quantity").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_allocation_proposal_batch").on(
      t.transferProposalId,
      t.batchId
    ),
    index("idx_allocation_batch_id").on(t.batchId),
    check("chk_allocation_qty_pos", sql`${t.allocatedQuantity} > 0`),
  ]
);

export const procurementRecommendations = pgTable(
  "procurement_recommendations",
  {
    id: serial("id").primaryKey(),
    facilityId: integer("facility_id")
      .notNull()
      .references(() => facilities.id, { onDelete: "cascade" }),
    medicineId: integer("medicine_id")
      .notNull()
      .references(() => medicines.id, { onDelete: "cascade" }),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    forecastDailyDemand: numeric("forecast_daily_demand", {
      precision: 12,
      scale: 4,
    }).notNull(),
    leadTimeDemand: numeric("lead_time_demand", {
      precision: 12,
      scale: 2,
    }).notNull(),
    safetyStockUnits: integer("safety_stock_units").notNull(),
    usableInventory: integer("usable_inventory").notNull(),
    confirmedIncomingUnits: integer("confirmed_incoming_units").notNull(),
    pendingRedistributionInUnits: integer(
      "pending_redistribution_in_units"
    ).notNull(),
    approvedRedistributionInUnits: integer("approved_redistribution_in_units")
      .notNull()
      .default(0),
    rawDeficitWithoutTransfer: integer(
      "raw_deficit_without_transfer"
    ).notNull(),
    rawDeficitAfterTransfer: integer("raw_deficit_after_transfer").notNull(),
    recommendedQuantityWithoutTransfer: integer(
      "recommended_quantity_without_transfer"
    ).notNull(),
    recommendedQuantityAfterTransfer: integer(
      "recommended_quantity_after_transfer"
    ).notNull(),
    estimatedCostWithoutTransfer: numeric("estimated_cost_without_transfer", {
      precision: 12,
      scale: 2,
    }).notNull(),
    estimatedCostAfterTransfer: numeric("estimated_cost_after_transfer", {
      precision: 12,
      scale: 2,
    }).notNull(),
    currencyCode: text("currency_code").notNull().default("INR"),
    urgency: procurementUrgencyEnum("urgency").notNull(),
    status: procurementStatusEnum("status").notNull().default("recommended"),
    draftReference: text("draft_reference"),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_procurement_facility_medicine").on(
      t.facilityId,
      t.medicineId
    ),
    index("idx_procurement_urgency").on(t.urgency),
    index("idx_procurement_status").on(t.status),
    check("chk_proc_safety_non_neg", sql`${t.safetyStockUnits} >= 0`),
    check("chk_proc_usable_non_neg", sql`${t.usableInventory} >= 0`),
    check("chk_proc_incoming_non_neg", sql`${t.confirmedIncomingUnits} >= 0`),
    check(
      "chk_proc_pending_xfer_non_neg",
      sql`${t.pendingRedistributionInUnits} >= 0`
    ),
    check(
      "chk_proc_approved_xfer_non_neg",
      sql`${t.approvedRedistributionInUnits} >= 0`
    ),
    check(
      "chk_proc_qty_without_non_neg",
      sql`${t.recommendedQuantityWithoutTransfer} >= 0`
    ),
    check(
      "chk_proc_qty_after_non_neg",
      sql`${t.recommendedQuantityAfterTransfer} >= 0`
    ),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    actorUserId: integer("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorRole: userRoleEnum("actor_role"),
    reason: text("reason").notNull(),
    previousState: jsonb("previous_state"),
    newState: jsonb("new_state"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_audit_entity").on(t.entityType, t.entityId),
    index("idx_audit_created_at").on(t.createdAt),
  ]
);
