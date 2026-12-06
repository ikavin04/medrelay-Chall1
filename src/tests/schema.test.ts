import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import * as schema from "@/database/schema";

describe("Drizzle PostgreSQL database schema", () => {
  it("defines all 15 required tables including auth and ledger tables", () => {
    const tableNames = [
      schema.users,
      schema.sessions,
      schema.facilities,
      schema.medicines,
      schema.suppliers,
      schema.inventoryBatches,
      schema.inventoryMovements,
      schema.consumptionRecords,
      schema.routeEstimates,
      schema.stockoutPredictions,
      schema.expiryPredictions,
      schema.transferProposals,
      schema.transferAllocations,
      schema.procurementRecommendations,
      schema.auditLogs,
    ].map((tbl) => getTableConfig(tbl).name);

    expect(tableNames).toEqual([
      "users",
      "sessions",
      "facilities",
      "medicines",
      "suppliers",
      "inventory_batches",
      "inventory_movements",
      "consumption_records",
      "route_estimates",
      "stockout_predictions",
      "expiry_predictions",
      "transfer_proposals",
      "transfer_allocations",
      "procurement_recommendations",
      "audit_logs",
    ]);
  });

  it("enforces non-negative quantity CHECK constraints and batch preservation columns", () => {
    const batchConfig = getTableConfig(schema.inventoryBatches);
    const checkNames = batchConfig.checks.map((c) => c.name);
    expect(checkNames).toContain("chk_batches_on_hand_non_neg");
    expect(checkNames).toContain("chk_batches_reserved_non_neg");
    expect(checkNames).toContain("chk_batches_incoming_non_neg");
    expect(checkNames).toContain("chk_batches_reserved_lte_on_hand");

    const columnNames = batchConfig.columns.map((c) => c.name);
    expect(columnNames).toContain("on_hand_quantity");
    expect(columnNames).toContain("reserved_quantity");
    expect(columnNames).toContain("confirmed_incoming_quantity");
    expect(columnNames).toContain("strength");
    expect(columnNames).toContain("formulation");
    expect(columnNames).toContain("storage_requirement");
    expect(columnNames).toContain("expiry_date");
    expect(columnNames).toContain("origin_batch_id");
  });

  it("enforces distinct facilities and positive quantities on transfer_proposals", () => {
    const transferConfig = getTableConfig(schema.transferProposals);
    const checkNames = transferConfig.checks.map((c) => c.name);
    expect(checkNames).toContain("chk_transfer_distinct_facilities");
    expect(checkNames).toContain("chk_transfer_proposed_qty_pos");
    expect(checkNames).toContain("chk_transfer_approved_qty_pos");
  });
});
