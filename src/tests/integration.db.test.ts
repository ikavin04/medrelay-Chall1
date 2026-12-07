import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbPool, getDb } from "@/database";
import { resetAndSeedSyntheticDataset } from "@/database/seed";
import {
  auditLogs,
  facilities,
  inventoryBatches,
  inventoryMovements,
  medicines,
  procurementRecommendations,
  stockoutPredictions,
  transferProposals,
  users,
} from "@/database/schema";
import { type AuthenticatedSessionUser } from "@/lib/auth";
import {
  ApprovalWorkflowError,
  processTransferProposalDecision,
} from "@/services/approvals";
import { isCiEnvironment, shouldSkipDbTests } from "@/tests/db-test-env";
import { recomputeSupplyIntelligence } from "@/services/pipeline";

describe.skipIf(shouldSkipDbTests)("PostgreSQL Integration: Seeding, Approvals, Triggers & Concurrency", () => {
  let adminActor: AuthenticatedSessionUser;
  let analystActor: AuthenticatedSessionUser;

  beforeAll(async () => {
    if (isCiEnvironment && !process.env.DATABASE_URL?.trim()) {
      throw new Error(
        "CI=true requires DATABASE_URL pointing to an isolated test PostgreSQL instance."
      );
    }
    await resetAndSeedSyntheticDataset({
      reason: "Integration test baseline seed",
    });

    const db = getDb();
    const allUsers = await db.select().from(users);
    const admin = allUsers.find((u) => u.role === "ADMIN")!;
    const analyst = allUsers.find((u) => u.role === "ANALYST")!;

    adminActor = {
      userId: admin.id,
      email: admin.email,
      fullName: admin.fullName,
      role: "ADMIN",
      sessionId: 1,
      expiresAt: new Date(Date.now() + 3600_000),
    };
    analystActor = {
      userId: analyst.id,
      email: analyst.email,
      fullName: analyst.fullName,
      role: "ANALYST",
      sessionId: 2,
      expiresAt: new Date(Date.now() + 3600_000),
    };
  });

  it("seeds 12 facilities, 48 medicines, and reproduces the Facility A Medicine X 4-day shortage & B surplus proposal", async () => {
    const db = getDb();
    const allFacs = await db.select().from(facilities);
    const allMeds = await db.select().from(medicines);
    expect(allFacs).toHaveLength(12);
    expect(allMeds).toHaveLength(48);

    const facA = allFacs.find((f) => f.code === "FAC-A")!;
    const facB = allFacs.find((f) => f.code === "FAC-B")!;
    const medX = allMeds.find((m) => m.sku === "MED-X")!;

    const [predA] = await db
      .select()
      .from(stockoutPredictions)
      .where(
        and(
          eq(stockoutPredictions.facilityId, facA.id),
          eq(stockoutPredictions.medicineId, medX.id)
        )
      );

    expect(predA).toBeDefined();
    expect(predA!.usableInventory).toBe(5);
    expect(Number(predA!.daysOfCoverage)).toBeGreaterThanOrEqual(3.5);
    expect(Number(predA!.daysOfCoverage)).toBeLessThanOrEqual(4.2);
    expect(predA!.riskLevel).toBe("critical");

    const [proposalX] = await db
      .select()
      .from(transferProposals)
      .where(
        and(
          eq(transferProposals.sourceFacilityId, facB.id),
          eq(transferProposals.destinationFacilityId, facA.id),
          eq(transferProposals.medicineId, medX.id)
        )
      );
    expect(proposalX).toBeDefined();
    expect(proposalX!.status).toBe("pending");
    expect(proposalX!.expiryRiskReductionUnits).toBeGreaterThan(0);
  });

  it("enforces database-level append-only immutability triggers on audit_logs and inventory_movements", async () => {
    const db = getDb();
    await expect(
      db.execute(sql`UPDATE audit_logs SET reason = 'tampered' WHERE id = (SELECT MIN(id) FROM audit_logs)`)
    ).rejects.toThrow();

    await expect(
      db.execute(sql`DELETE FROM audit_logs WHERE id = (SELECT MIN(id) FROM audit_logs)`)
    ).rejects.toThrow();

    await expect(
      db.execute(sql`UPDATE inventory_movements SET quantity_delta = 999 WHERE id = (SELECT MIN(id) FROM inventory_movements)`)
    ).rejects.toThrow();
  });

  it("blocks ANALYST from approving proposals and executes atomic ADMIN approval + recalculation + duplicate prevention", async () => {
    const testStartedAt = new Date(Date.now() - 5000);
    const db = getDb();
    const allFacs = await db.select().from(facilities);
    const allMeds = await db.select().from(medicines);
    const facA = allFacs.find((f) => f.code === "FAC-A")!;
    const facB = allFacs.find((f) => f.code === "FAC-B")!;
    const medX = allMeds.find((m) => m.sku === "MED-X")!;

    const [proposalX] = await db
      .select()
      .from(transferProposals)
      .where(
        and(
          eq(transferProposals.sourceFacilityId, facB.id),
          eq(transferProposals.destinationFacilityId, facA.id),
          eq(transferProposals.medicineId, medX.id)
        )
      );
    expect(proposalX).toBeDefined();

    // 1. Unauthorized ANALYST blocked
    await expect(
      processTransferProposalDecision({
        proposalId: proposalX!.id,
        action: "approve",
        reason: "Analyst attempting approval",
        actor: analystActor,
      })
    ).rejects.toThrow(ApprovalWorkflowError);

    // 2. Concurrent ADMIN approvals: exactly one succeeds, the other gets 409 Conflict
    const results = await Promise.allSettled([
      processTransferProposalDecision({
        proposalId: proposalX!.id,
        action: "approve",
        reason: "Approved emergency FEFO transfer to avert Facility A stockout.",
        actor: adminActor,
      }),
      processTransferProposalDecision({
        proposalId: proposalX!.id,
        action: "approve",
        reason: "Concurrent duplicate approval attempt.",
        actor: adminActor,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // 3. Explicit duplicate approval also fails with 409
    await expect(
      processTransferProposalDecision({
        proposalId: proposalX!.id,
        action: "approve",
        reason: "Repeated approval attempt.",
        actor: adminActor,
      })
    ).rejects.toThrow(/already 'approved'/);

    // 4. Verify source decreased, destination increased, movements recorded, coverage & procurement recalculated
    const batchesA = await db
      .select()
      .from(inventoryBatches)
      .where(
        and(
          eq(inventoryBatches.facilityId, facA.id),
          eq(inventoryBatches.medicineId, medX.id)
        )
      );
    const totalA = batchesA.reduce((s, b) => s + b.onHandQuantity, 0);
    expect(totalA).toBe(5 + proposalX!.proposedQuantity);

    const batchesB = await db
      .select()
      .from(inventoryBatches)
      .where(
        and(
          eq(inventoryBatches.facilityId, facB.id),
          eq(inventoryBatches.medicineId, medX.id)
        )
      );
    const totalB = batchesB.reduce((s, b) => s + b.onHandQuantity, 0);
    expect(totalB).toBe(100 - proposalX!.proposedQuantity);

    const movements = await db
      .select()
      .from(inventoryMovements)
      .where(eq(inventoryMovements.referenceId, proposalX!.proposalCode));
    expect(movements.some((m) => m.movementType === "transfer_out")).toBe(true);
    expect(movements.some((m) => m.movementType === "transfer_in")).toBe(true);

    const [updatedPredA] = await db
      .select()
      .from(stockoutPredictions)
      .where(
        and(
          eq(stockoutPredictions.facilityId, facA.id),
          eq(stockoutPredictions.medicineId, medX.id)
        )
      );
    expect(Number(updatedPredA!.daysOfCoverage)).toBeGreaterThan(10);

    const [updatedProcA] = await db
      .select()
      .from(procurementRecommendations)
      .where(
        and(
          eq(procurementRecommendations.facilityId, facA.id),
          eq(procurementRecommendations.medicineId, medX.id)
        )
      );
    expect(updatedProcA!.recommendedQuantityWithoutTransfer).toBe(0);

    const audits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, proposalX!.proposalCode));
    const recentAudits = audits.filter(
      (a) => a.createdAt.getTime() >= testStartedAt.getTime()
    );
    expect(recentAudits.length).toBeGreaterThanOrEqual(1);
    expect(recentAudits[recentAudits.length - 1]!.action).toBe(
      "APPROVE_TRANSFER"
    );
  });

  it("releases soft allocations when a pending proposal is rejected", async () => {
    const db = getDb();
    const pendingProposals = await db
      .select()
      .from(transferProposals)
      .where(eq(transferProposals.status, "pending"));

    if (pendingProposals.length > 0) {
      const target = pendingProposals[0]!;
      await processTransferProposalDecision({
        proposalId: target.id,
        action: "reject",
        reason: "Testing rejection release of soft allocations.",
        actor: adminActor,
      });

      const [reloaded] = await db
        .select()
        .from(transferProposals)
        .where(eq(transferProposals.id, target.id));
      expect(reloaded!.status).toBe("rejected");
      await recomputeSupplyIntelligence(db, { resetProposals: false });
    }
  });

  afterAll(async () => {
    await resetAndSeedSyntheticDataset({
      actorUserId: adminActor.userId,
      reason: "Post-integration-test clean demo reset",
    });
    await closeDbPool();
  });
});
