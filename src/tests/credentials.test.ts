import { and, count, eq } from "drizzle-orm";
import fs from "fs";
import path from "path";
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
import {
  hasTestDatabase,
  shouldSkipDbTests,
} from "@/tests/db-test-env";
import { verifyPassword } from "@/lib/auth";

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
    if (hasTestDatabase) {
      await closeDbPool();
    }
  });

  it("ignores blank env vars and never falls back to legacy default passwords", () => {
    vi.stubEnv("NODE_ENV", "production");

    const empty = resolveConfiguredDemoPasswords({
      DEMO_ADMIN_PASSWORD: "   ",
      DEMO_ANALYST_PASSWORD: "",
    });
    expect(empty.adminPassword).toBeUndefined();
    expect(empty.analystPassword).toBeUndefined();

    const unset = resolveConfiguredDemoPasswords({});
    expect(unset.adminPassword).toBeUndefined();
    expect(unset.analystPassword).toBeUndefined();
    expect(unset.adminPassword).not.toBe("MedRelayAdmin!2026");
    expect(unset.analystPassword).not.toBe("MedRelayAnalyst!2026");

    const explicit = resolveConfiguredDemoPasswords({
      DEMO_ADMIN_PASSWORD: "  CustomPass!2026  ",
    });
    expect(explicit.adminPassword).toBe("CustomPass!2026");
    expect(explicit.analystPassword).toBeUndefined();
  });

  it("contains zero hardcoded legacy default passwords in credential and seed source modules", () => {
    const legacyAdmin = ["MedRelay", "Admin!2026"].join("");
    const legacyAnalyst = ["MedRelay", "Analyst!2026"].join("");

    for (const relPath of [
      "src/database/credentials.ts",
      "src/database/seed.ts",
      "src/database/sync-credentials-cli.ts",
    ]) {
      const content = fs.readFileSync(
        path.resolve(process.cwd(), relPath),
        "utf8"
      );
      expect(content).not.toContain(legacyAdmin);
      expect(content).not.toContain(legacyAnalyst);
      expect(content).not.toContain("allowDefaults");
    }
  });

  it("throws without calling database when demo password env vars are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
    vi.stubEnv("DEMO_ANALYST_PASSWORD", "");

    await expect(syncDemoUserCredentials()).rejects.toThrow(
      /No demo account password environment variables configured/i
    );
  });

  it("validates short or invalid ADMIN and ANALYST passwords before requiring DATABASE_URL and never discloses plaintext secrets", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const tooShortAdmin = "Bad!123";
    const tooShortAnalyst = "Short!1";
    const validPass = "ValidLongPass!2026";

    try {
      await syncDemoUserCredentials({
        adminPassword: tooShortAdmin,
        analystPassword: validPass,
      });
      expect.unreachable("Expected ADMIN preflight validation to throw");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      expect(msg).toMatch(/ADMIN.*at least 8 characters long/i);
      expect(msg).not.toMatch(/DATABASE_URL/i);
      expect(msg).not.toContain(tooShortAdmin);
      expect(msg).not.toContain(validPass);
    }

    try {
      await syncDemoUserCredentials({
        adminPassword: validPass,
        analystPassword: tooShortAnalyst,
      });
      expect.unreachable("Expected ANALYST preflight validation to throw");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      expect(msg).toMatch(/ANALYST.*at least 8 characters long/i);
      expect(msg).not.toMatch(/DATABASE_URL/i);
      expect(msg).not.toContain(tooShortAnalyst);
      expect(msg).not.toContain(validPass);
    }

    // Also test env-resolved path with DATABASE_URL unset
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "tiny");
    vi.stubEnv("DEMO_ANALYST_PASSWORD", validPass);
    await expect(syncDemoUserCredentials()).rejects.toThrow(
      /ADMIN.*at least 8 characters long/i
    );
  });

  it("skips safely without touching database when skipIfMissing is enabled and env vars are absent", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
    vi.stubEnv("DEMO_ANALYST_PASSWORD", "");

    const res = await syncDemoUserCredentials({ skipIfMissing: true });
    expect(res.accounts).toEqual([
      {
        email: DEMO_ADMIN_EMAIL,
        role: "ADMIN",
        status: "skipped",
        sessionsRevoked: 0,
      },
      {
        email: DEMO_ANALYST_EMAIL,
        role: "ANALYST",
        status: "skipped",
        sessionsRevoked: 0,
      },
    ]);
  });

  it.skipIf(shouldSkipDbTests)(
    "creates scrypt-hashed ADMIN & ANALYST accounts when absent and does not provision defaults when missing inside a rolled-back transaction",
    async () => {
      const db = getDb();
      const createdAdminPass = "CreatedAdminSecret!2026";
      const createdAnalystPass = "CreatedAnalystSecret!2026";

      await expect(
        db.transaction(async (tx) => {
          // Temporarily alias existing demo rows within rolled-back tx so INSERT paths are exercised against real PostgreSQL
          await tx
            .update(users)
            .set({ email: "__tmp_backup_admin@medrelay.local" })
            .where(eq(users.email, DEMO_ADMIN_EMAIL));
          await tx
            .update(users)
            .set({ email: "__tmp_backup_analyst@medrelay.local" })
            .where(eq(users.email, DEMO_ANALYST_EMAIL));

          vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
          vi.stubEnv("DEMO_ANALYST_PASSWORD", "");
          const skippedMissing = await syncDemoUserCredentials({
            tx,
            skipIfMissing: true,
          });
          expect(skippedMissing.accounts.every((a) => a.status === "skipped")).toBe(
            true
          );
          const afterMissing = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, DEMO_ADMIN_EMAIL));
          expect(afterMissing).toHaveLength(0);

          const created = await syncDemoUserCredentials({
            tx,
            adminPassword: createdAdminPass,
            analystPassword: createdAnalystPass,
            writeAuditLog: true,
            revokeStaleSessions: true,
          });
          expect(created.accounts.map((a) => a.status)).toEqual([
            "created",
            "created",
          ]);

          const [createdAdmin] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ADMIN_EMAIL))
            .limit(1);
          const [createdAnalyst] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ANALYST_EMAIL))
            .limit(1);

          expect(createdAdmin?.role).toBe("ADMIN");
          expect(createdAnalyst?.role).toBe("ANALYST");
          expect(createdAdmin?.passwordHash).toMatch(/^scrypt\$/);
          expect(createdAnalyst?.passwordHash).toMatch(/^scrypt\$/);
          expect(
            await verifyPassword(createdAdminPass, createdAdmin!.passwordHash)
          ).toBe(true);
          expect(
            await verifyPassword(
              createdAnalystPass,
              createdAnalyst!.passwordHash
            )
          ).toBe(true);
          expect(
            await verifyPassword("MedRelayAdmin!2026", createdAdmin!.passwordHash)
          ).toBe(false);
          expect(
            await verifyPassword(
              "MedRelayAnalyst!2026",
              createdAnalyst!.passwordHash
            )
          ).toBe(false);

          throw new IntentionalTestRollback();
        })
      ).rejects.toThrow(IntentionalTestRollback);
    }
  );

  it.skipIf(shouldSkipDbTests)(
    "updates existing ADMIN & ANALYST scrypt hashes idempotently, preserves roles & data, and revokes stale sessions inside a rolled-back transaction",
    async () => {
      const db = getDb();

      await expect(
        db.transaction(async (tx) => {
          // Ensure prerequisite baseline accounts exist inside rolled-back tx even on a freshly migrated empty CI DB
          await syncDemoUserCredentials({
            tx,
            adminPassword: "PreRotationBaselineAdmin!26",
            analystPassword: "PreRotationBaselineAnalyst!26",
            writeAuditLog: false,
            revokeStaleSessions: false,
          });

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
          });
          expect(
            partialSync.accounts.find((a) => a.role === "ADMIN")!.status
          ).toBe("updated");
          expect(
            partialSync.accounts.find((a) => a.role === "ANALYST")!.status
          ).toBe("skipped");

          // 4. Missing credentials with skipIfMissing must NOT overwrite hashes or revoke active sessions
          const [activePostSession] = await tx
            .insert(sessions)
            .values({
              userId: analystAfter!.id,
              tokenHash: "active_session_preserved_when_missing_env_1234567890",
              expiresAt: new Date(Date.now() + 3600_000),
            })
            .returning({ id: sessions.id });

          vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
          vi.stubEnv("DEMO_ANALYST_PASSWORD", "");
          const missingRes = await syncDemoUserCredentials({
            tx,
            skipIfMissing: true,
            writeAuditLog: true,
            revokeStaleSessions: true,
          });
          expect(missingRes.accounts.every((a) => a.status === "skipped")).toBe(
            true
          );

          const [analystAfterMissing] = await tx
            .select()
            .from(users)
            .where(eq(users.email, DEMO_ANALYST_EMAIL))
            .limit(1);
          const [sessionPreserved] = await tx
            .select()
            .from(sessions)
            .where(eq(sessions.id, activePostSession!.id));
          expect(analystAfterMissing!.passwordHash).toBe(
            analystAfter!.passwordHash
          );
          expect(sessionPreserved!.revokedAt).toBeNull();

          // 5. Verify audit logs never contain plaintext credentials
          const syncAudits = await tx
            .select()
            .from(auditLogs)
            .where(eq(auditLogs.entityType, "USER_CREDENTIAL_SYNC"));
          const serializedAudits = JSON.stringify(syncAudits);
          expect(serializedAudits).not.toContain(rotatedAdminPass);
          expect(serializedAudits).not.toContain(rotatedAnalystPass);
          expect(serializedAudits).not.toContain("SecondRotatedAdmin!888");
          expect(JSON.stringify(firstSync)).not.toContain(rotatedAdminPass);

          throw new IntentionalTestRollback();
        })
      ).rejects.toThrow(IntentionalTestRollback);
    }
  );

  it.skipIf(shouldSkipDbTests)(
    "rolls back password hash updates completely when transaction fails",
    async () => {
      const db = getDb();
      const [adminInitial] = await db
        .select()
        .from(users)
        .where(and(eq(users.email, DEMO_ADMIN_EMAIL)))
        .limit(1);

      await expect(
        db.transaction(async (tx) => {
          await syncDemoUserCredentials({
            tx,
            adminPassword: "RollbackCheckSecret!2026",
            analystPassword: "",
            writeAuditLog: true,
            revokeStaleSessions: true,
          });
          throw new IntentionalTestRollback();
        })
      ).rejects.toThrow(IntentionalTestRollback);

      const [adminAfterRollback] = await db
        .select()
        .from(users)
        .where(eq(users.email, DEMO_ADMIN_EMAIL))
        .limit(1);
      expect(adminAfterRollback?.passwordHash ?? null).toBe(
        adminInitial?.passwordHash ?? null
      );
    }
  );
});
