import { count, eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { closeDbPool, getDb } from "@/database";
import {
  DEMO_ADMIN_EMAIL,
  DEMO_ANALYST_EMAIL,
  resolveConfiguredDemoPasswords,
  syncDemoUserCredentials,
} from "@/database/credentials";
import {
  auditLogs,
  consumptionRecords,
  inventoryBatches,
  sessions,
  transferProposals,
  users,
} from "@/database/schema";
import { verifyPassword } from "@/lib/auth";

try {
  process.loadEnvFile?.();
} catch {
  // Optional
}

const hasDb = Boolean(process.env.DATABASE_URL);

class IntentionalTestRollback extends Error {
  constructor() {
    super("ROLLBACK_TEST_TX");
  }
}

describe("Demo credential resolution & non-destructive password sync", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (hasDb) {
      await closeDbPool();
    }
  });

  it("ignores blank env vars and withholds defaults unless explicitly requested", () => {
    const empty = resolveConfiguredDemoPasswords(
      { DEMO_ADMIN_PASSWORD: "   ", DEMO_ANALYST_PASSWORD: "" },
      false
    );
    expect(empty.adminPassword).toBeUndefined();
    expect(empty.analystPassword).toBeUndefined();

    const withDefaults = resolveConfiguredDemoPasswords({}, true);
    expect(withDefaults.adminPassword).toBeDefined();
    expect(withDefaults.analystPassword).toBeDefined();

    const explicit = resolveConfiguredDemoPasswords(
      { DEMO_ADMIN_PASSWORD: "  CustomPass!2026  " },
      false
    );
    expect(explicit.adminPassword).toBe("CustomPass!2026");
    expect(explicit.analystPassword).toBeUndefined();
  });

  it("throws without calling database when no demo password env vars are set", async () => {
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
    vi.stubEnv("DEMO_ANALYST_PASSWORD", "");

    await expect(
      syncDemoUserCredentials({ allowDefaults: false })
    ).rejects.toThrow(/No demo account password environment variables configured/i);
  });

  it.skipIf(!hasDb)(
    "updates existing ADMIN & ANALYST scrypt hashes idempotently, preserves roles & data, and revokes stale sessions inside a rolled-back transaction",
    async () => {
      const db = getDb();

      await expect(
        db.transaction(async (tx) => {
          const [batchesBefore] = await tx
            .select({ total: count() })
            .from(inventoryBatches);
          const [consumptionBefore] = await tx
            .select({ total: count() })
            .from(consumptionRecords);
          const [proposalsBefore] = await tx
            .select({ total: count() })
            .from(transferProposals);
          const [auditsBefore] = await tx
            .select({ total: count() })
            .from(auditLogs);

          const [adminBefore] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ADMIN_EMAIL))
            .limit(1);
          const [analystBefore] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ANALYST_EMAIL))
            .limit(1);

          expect(adminBefore).toBeDefined();
          expect(analystBefore).toBeDefined();

          // Insert active pre-rotation session for ADMIN
          const [preSession] = await tx
            .insert(sessions)
            .values({
              userId: adminBefore!.id,
              tokenHash: "test_token_hash_for_rotation_verification_only_1234567890",
              expiresAt: new Date(Date.now() + 3600_000),
            })
            .returning({ id: sessions.id });

          const rotatedAdminPass = "RotatedAdminTest!999";
          const rotatedAnalystPass = "RotatedAnalystTest!999";

          // 1. Rotate both passwords non-destructively
          const firstSync = await syncDemoUserCredentials({
            tx,
            adminPassword: rotatedAdminPass,
            analystPassword: rotatedAnalystPass,
            allowDefaults: false,
            writeAuditLog: true,
            revokeStaleSessions: true,
          });

          const adminItem = firstSync.accounts.find((a) => a.role === "ADMIN")!;
          const analystItem = firstSync.accounts.find(
            (a) => a.role === "ANALYST"
          )!;
          expect(["updated", "created"]).toContain(adminItem.status);
          expect(["updated", "created"]).toContain(analystItem.status);
          expect(adminItem.sessionsRevoked).toBeGreaterThanOrEqual(1);

          const [adminAfter] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ADMIN_EMAIL))
            .limit(1);
          const [analystAfter] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ANALYST_EMAIL))
            .limit(1);

          expect(adminAfter!.role).toBe("ADMIN");
          expect(analystAfter!.role).toBe("ANALYST");
          expect(adminAfter!.passwordHash).toMatch(/^scrypt\$/);
          expect(analystAfter!.passwordHash).toMatch(/^scrypt\$/);
          expect(adminAfter!.passwordHash).not.toBe(rotatedAdminPass);
          expect(analystAfter!.passwordHash).not.toBe(rotatedAnalystPass);
          expect(
            await verifyPassword(rotatedAdminPass, adminAfter!.passwordHash)
          ).toBe(true);
          expect(
            await verifyPassword(rotatedAnalystPass, analystAfter!.passwordHash)
          ).toBe(true);
          expect(
            await verifyPassword("WrongPassword!2026", adminAfter!.passwordHash)
          ).toBe(false);

          // Pre-rotation session must be revoked
          const [sessionAfter] = await tx
            .select()
            .from(sessions)
            .where(eq(sessions.id, preSession!.id));
          expect(sessionAfter!.revokedAt).not.toBeNull();

          // Zero inventory, consumption, or transfer data deleted
          const [batchesAfter] = await tx
            .select({ total: count() })
            .from(inventoryBatches);
          const [consumptionAfter] = await tx
            .select({ total: count() })
            .from(consumptionRecords);
          const [proposalsAfter] = await tx
            .select({ total: count() })
            .from(transferProposals);
          const [auditsAfterFirst] = await tx
            .select({ total: count() })
            .from(auditLogs);

          expect(batchesAfter!.total).toBe(batchesBefore!.total);
          expect(consumptionAfter!.total).toBe(consumptionBefore!.total);
          expect(proposalsAfter!.total).toBe(proposalsBefore!.total);
          expect(Number(auditsAfterFirst!.total)).toBe(
            Number(auditsBefore!.total) + 2
          );

          // 2. Second run with identical passwords must be strictly idempotent
          const secondSync = await syncDemoUserCredentials({
            tx,
            adminPassword: rotatedAdminPass,
            analystPassword: rotatedAnalystPass,
            allowDefaults: false,
            writeAuditLog: true,
            revokeStaleSessions: true,
          });
          expect(
            secondSync.accounts.every(
              (a) => a.status === "unchanged" && a.sessionsRevoked === 0
            )
          ).toBe(true);

          const [adminAfterSecond] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ADMIN_EMAIL))
            .limit(1);
          const [auditsAfterSecond] = await tx
            .select({ total: count() })
            .from(auditLogs);

          expect(adminAfterSecond!.passwordHash).toBe(adminAfter!.passwordHash);
          expect(auditsAfterSecond!.total).toBe(auditsAfterFirst!.total);

          // 3. Partial env sync updates only provided role and skips omitted role
          const partialSync = await syncDemoUserCredentials({
            tx,
            adminPassword: "SecondRotatedAdmin!888",
            analystPassword: "",
            allowDefaults: false,
          });
          expect(
            partialSync.accounts.find((a) => a.role === "ADMIN")!.status
          ).toBe("updated");
          expect(
            partialSync.accounts.find((a) => a.role === "ANALYST")!.status
          ).toBe("skipped");

          throw new IntentionalTestRollback();
        })
      ).rejects.toThrow(IntentionalTestRollback);
    }
  );
});
