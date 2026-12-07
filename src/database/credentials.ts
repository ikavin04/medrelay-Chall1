import { and, eq, isNull } from "drizzle-orm";
import { type MedrelayDatabase, withDbTransaction } from "@/database";
import { auditLogs, sessions, users } from "@/database/schema";
import { hashPassword, type UserRole, verifyPassword } from "@/lib/auth";

export const DEMO_ADMIN_EMAIL = "admin@medrelay.local";
export const DEMO_ANALYST_EMAIL = "analyst@medrelay.local";

export type MedrelayTx = Parameters<
  Parameters<MedrelayDatabase["transaction"]>[0]
>[0];

export interface DemoCredentialSyncItem {
  email: string;
  role: UserRole;
  status: "created" | "updated" | "unchanged" | "skipped";
  sessionsRevoked: number;
}

export interface DemoCredentialSyncResult {
  accounts: DemoCredentialSyncItem[];
}

interface TargetDemoAccount {
  email: string;
  fullName: string;
  role: UserRole;
  password: string | undefined;
}

function normalizeOptionalSecret(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolves server-side demo password environment variables without ever returning
 * or logging raw values when empty unless allowDefaults is explicitly enabled for seed.
 */
export function resolveConfiguredDemoPasswords(
  env: Record<string, string | undefined> = process.env,
  allowDefaults = false
): {
  adminPassword: string | undefined;
  analystPassword: string | undefined;
} {
  const envAdmin = normalizeOptionalSecret(env.DEMO_ADMIN_PASSWORD);
  const envAnalyst = normalizeOptionalSecret(env.DEMO_ANALYST_PASSWORD);

  return {
    adminPassword: envAdmin ?? (allowDefaults ? "MedRelayAdmin!2026" : undefined),
    analystPassword:
      envAnalyst ?? (allowDefaults ? "MedRelayAnalyst!2026" : undefined),
  };
}

/**
 * Safely and idempotently creates or updates ADMIN and ANALYST password hashes
 * from server environment variables without modifying inventory, transfers,
 * consumption records, or existing audit history.
 */
export async function syncDemoUserCredentials(options?: {
  tx?: MedrelayTx;
  adminPassword?: string;
  analystPassword?: string;
  allowDefaults?: boolean;
  writeAuditLog?: boolean;
  revokeStaleSessions?: boolean;
}): Promise<DemoCredentialSyncResult> {
  const envResolved = resolveConfiguredDemoPasswords(
    process.env,
    options?.allowDefaults ?? false
  );
  const adminPassword =
    options?.adminPassword !== undefined
      ? normalizeOptionalSecret(options.adminPassword)
      : envResolved.adminPassword;
  const analystPassword =
    options?.analystPassword !== undefined
      ? normalizeOptionalSecret(options.analystPassword)
      : envResolved.analystPassword;

  if (!adminPassword && !analystPassword) {
    throw new Error(
      "No demo account password environment variables configured. Set DEMO_ADMIN_PASSWORD and/or DEMO_ANALYST_PASSWORD."
    );
  }

  const writeAuditLog = options?.writeAuditLog ?? true;
  const revokeStaleSessions = options?.revokeStaleSessions ?? true;

  const targets: TargetDemoAccount[] = [
    {
      email: DEMO_ADMIN_EMAIL,
      fullName: "Dr. Meera Nair (Supply Admin)",
      role: "ADMIN",
      password: adminPassword,
    },
    {
      email: DEMO_ANALYST_EMAIL,
      fullName: "Rohan Verma (Supply Analyst)",
      role: "ANALYST",
      password: analystPassword,
    },
  ];

  const runSync = async (tx: MedrelayTx): Promise<DemoCredentialSyncResult> => {
    const accounts: DemoCredentialSyncItem[] = [];

    for (const target of targets) {
      if (!target.password) {
        accounts.push({
          email: target.email,
          role: target.role,
          status: "skipped",
          sessionsRevoked: 0,
        });
        continue;
      }

      if (target.password.length < 8) {
        throw new Error(
          `Configured password for ${target.role} must be at least 8 characters long.`
        );
      }

      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.email, target.email))
        .limit(1);

      if (!existing) {
        const passwordHash = await hashPassword(target.password);
        const [inserted] = await tx
          .insert(users)
          .values({
            email: target.email,
            fullName: target.fullName,
            passwordHash,
            role: target.role,
            isActive: true,
          })
          .returning({ id: users.id, role: users.role });

        if (writeAuditLog && inserted) {
          await tx.insert(auditLogs).values({
            entityType: "USER_CREDENTIAL_SYNC",
            entityId: inserted.role,
            action: "CREATE_DEMO_ACCOUNT",
            actorUserId: inserted.id,
            actorRole: inserted.role,
            reason:
              "Authorized server environment provisioning created scrypt-hashed account.",
            previousState: null,
            newState: { role: inserted.role },
          });
        }

        accounts.push({
          email: target.email,
          role: target.role,
          status: "created",
          sessionsRevoked: 0,
        });
        continue;
      }

      const matchesExisting = await verifyPassword(
        target.password,
        existing.passwordHash
      );

      if (matchesExisting) {
        accounts.push({
          email: target.email,
          role: existing.role,
          status: "unchanged",
          sessionsRevoked: 0,
        });
        continue;
      }

      const nextHash = await hashPassword(target.password);
      // Update password hash only, preserving existing id, role, fullName, and isActive
      await tx
        .update(users)
        .set({ passwordHash: nextHash })
        .where(eq(users.id, existing.id));

      let sessionsRevoked = 0;
      if (revokeStaleSessions) {
        const revoked = await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(
            and(eq(sessions.userId, existing.id), isNull(sessions.revokedAt))
          )
          .returning({ id: sessions.id });
        sessionsRevoked = revoked.length;
      }

      if (writeAuditLog) {
        await tx.insert(auditLogs).values({
          entityType: "USER_CREDENTIAL_SYNC",
          entityId: existing.role,
          action: "SYNC_DEMO_PASSWORD",
          actorUserId: existing.id,
          actorRole: existing.role,
          reason:
            "Authorized server environment credential sync rotated scrypt password hash.",
          previousState: null,
          newState: {
            role: existing.role,
            sessionsRevoked,
          },
        });
      }

      accounts.push({
        email: target.email,
        role: existing.role,
        status: "updated",
        sessionsRevoked,
      });
    }

    return { accounts };
  };

  if (options?.tx) {
    return runSync(options.tx);
  }
  return withDbTransaction(runSync);
}
