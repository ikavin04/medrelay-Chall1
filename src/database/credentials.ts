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

function validateConfiguredPassword(
  password: string | undefined,
  role: UserRole
): void {
  if (password !== undefined && password.length < 8) {
    throw new Error(
      `Configured password for ${role} must be at least 8 characters long.`
    );
  }
}

/**
 * Resolves server-side demo password environment variables without ever returning
 * or logging raw values or falling back to hardcoded defaults.
 */
export function resolveConfiguredDemoPasswords(
  env: Record<string, string | undefined> = process.env
): {
  adminPassword: string | undefined;
  analystPassword: string | undefined;
} {
  return {
    adminPassword: normalizeOptionalSecret(env.DEMO_ADMIN_PASSWORD),
    analystPassword: normalizeOptionalSecret(env.DEMO_ANALYST_PASSWORD),
  };
}

async function syncSingleAccount(
  tx: MedrelayTx,
  target: TargetDemoAccount,
  options: { writeAuditLog: boolean; revokeStaleSessions: boolean }
): Promise<DemoCredentialSyncItem> {
  if (!target.password) {
    return {
      email: target.email,
      role: target.role,
      status: "skipped",
      sessionsRevoked: 0,
    };
  }

  validateConfiguredPassword(target.password, target.role);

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

    if (options.writeAuditLog && inserted) {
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

    return {
      email: target.email,
      role: target.role,
      status: "created",
      sessionsRevoked: 0,
    };
  }

  if (await verifyPassword(target.password, existing.passwordHash)) {
    return {
      email: target.email,
      role: existing.role,
      status: "unchanged",
      sessionsRevoked: 0,
    };
  }

  const nextHash = await hashPassword(target.password);
  await tx
    .update(users)
    .set({ passwordHash: nextHash })
    .where(eq(users.id, existing.id));

  let sessionsRevoked = 0;
  if (options.revokeStaleSessions) {
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, existing.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    sessionsRevoked = revoked.length;
  }

  if (options.writeAuditLog) {
    await tx.insert(auditLogs).values({
      entityType: "USER_CREDENTIAL_SYNC",
      entityId: existing.role,
      action: "SYNC_DEMO_PASSWORD",
      actorUserId: existing.id,
      actorRole: existing.role,
      reason:
        "Authorized server environment credential sync rotated scrypt password hash.",
      previousState: null,
      newState: { role: existing.role, sessionsRevoked },
    });
  }

  return {
    email: target.email,
    role: existing.role,
    status: "updated",
    sessionsRevoked,
  };
}

/**
 * Safely and idempotently creates or updates ADMIN and ANALYST password hashes
 * from explicitly configured server environment variables without modifying inventory,
 * transfers, consumption records, or existing audit history. Fails closed unless
 * skipIfMissing is explicitly requested for non-destructive dataset seeding.
 */
export async function syncDemoUserCredentials(options?: {
  tx?: MedrelayTx;
  adminPassword?: string;
  analystPassword?: string;
  skipIfMissing?: boolean;
  writeAuditLog?: boolean;
  revokeStaleSessions?: boolean;
}): Promise<DemoCredentialSyncResult> {
  const envResolved = resolveConfiguredDemoPasswords(process.env);
  const adminPassword =
    options?.adminPassword !== undefined
      ? normalizeOptionalSecret(options.adminPassword)
      : envResolved.adminPassword;
  const analystPassword =
    options?.analystPassword !== undefined
      ? normalizeOptionalSecret(options.analystPassword)
      : envResolved.analystPassword;

  if (!adminPassword && !analystPassword) {
    if (options?.skipIfMissing) {
      return {
        accounts: [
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
        ],
      };
    }
    throw new Error(
      "No demo account password environment variables configured. Set DEMO_ADMIN_PASSWORD and/or DEMO_ANALYST_PASSWORD."
    );
  }

  // Preflight password validation must fail closed BEFORE opening a database transaction.
  validateConfiguredPassword(adminPassword, "ADMIN");
  validateConfiguredPassword(analystPassword, "ANALYST");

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
  const syncOpts = {
    writeAuditLog: options?.writeAuditLog ?? true,
    revokeStaleSessions: options?.revokeStaleSessions ?? true,
  };

  const runSync = async (tx: MedrelayTx): Promise<DemoCredentialSyncResult> => {
    const accounts: DemoCredentialSyncItem[] = [];
    for (const target of targets) {
      accounts.push(await syncSingleAccount(tx, target, syncOpts));
    }
    return { accounts };
  };

  return options?.tx ? runSync(options.tx) : withDbTransaction(runSync);
}
