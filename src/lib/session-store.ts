import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/database";
import { sessions, users } from "@/database/schema";
import {
  type AuthenticatedSessionUser,
  hashSessionToken,
  SESSION_TTL_HOURS,
  generateOpaqueSessionToken,
} from "@/lib/auth";

export async function createServerSession(
  userId: number,
  userAgent?: string
): Promise<{ rawToken: string; expiresAt: Date }> {
  const db = getDb();
  const rawToken = generateOpaqueSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
    userAgent: userAgent?.slice(0, 255) ?? null,
  });

  return { rawToken, expiresAt };
}

/**
 * Resolves a session cookie token strictly against PostgreSQL sessions + users.
 * Never reads or trusts any client-supplied user ID or role.
 */
export async function resolveAuthenticatedUser(
  rawToken: string | undefined | null
): Promise<AuthenticatedSessionUser | null> {
  if (!rawToken || rawToken.trim().length < 16) {
    return null;
  }

  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      fullName: users.fullName,
      role: users.role,
      isActive: users.isActive,
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    )
    .limit(1);

  const match = rows[0];
  if (!match || !match.isActive) {
    return null;
  }

  return {
    userId: match.userId,
    email: match.email,
    fullName: match.fullName,
    role: match.role,
    sessionId: match.sessionId,
    expiresAt: match.expiresAt,
  };
}

export async function revokeServerSession(rawToken: string): Promise<void> {
  if (!rawToken || rawToken.trim().length < 16) {
    return;
  }
  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(eq(sessions.tokenHash, tokenHash));
}
