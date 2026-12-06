import crypto from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(crypto.scrypt);

export const SESSION_COOKIE_NAME = "medrelay_session";
export const SESSION_TTL_HOURS = 12;

export const USER_ROLES = ["ADMIN", "ANALYST"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface AuthenticatedSessionUser {
  userId: number;
  email: string;
  fullName: string;
  role: UserRole;
  sessionId: number;
  expiresAt: Date;
}

const SCRYPT_KEY_LEN = 64;

/**
 * Hashes a plaintext password using scrypt with a unique 16-byte random salt.
 */
export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) {
    throw new Error("Password must be at least 8 characters long.");
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = (await scryptAsync(
    password,
    salt,
    SCRYPT_KEY_LEN
  )) as Buffer;
  return `scrypt$${salt}$${derivedKey.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash using timing-safe comparison.
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) {
    return false;
  }
  const expectedBuffer = Buffer.from(hexDigest, "hex");
  const derivedBuffer = (await scryptAsync(
    password,
    salt,
    expectedBuffer.length
  )) as Buffer;

  if (expectedBuffer.length !== derivedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuffer, derivedBuffer);
}

/**
 * Generates an opaque 256-bit random session token for the HttpOnly cookie.
 */
export function generateOpaqueSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Computes a server-side SHA-256 digest of the opaque token for database storage.
 * Raw session tokens are never persisted in PostgreSQL.
 */
export function hashSessionToken(rawToken: string, secret?: string): string {
  if (!rawToken || rawToken.trim().length < 16) {
    throw new Error("Invalid opaque session token.");
  }
  const hmacKey = secret ?? process.env.SESSION_SECRET ?? "";
  if (hmacKey.length >= 32) {
    return crypto.createHmac("sha256", hmacKey).update(rawToken).digest("hex");
  }
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function isSessionActive(
  session: { expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date()
): boolean {
  if (session.revokedAt !== null) return false;
  return session.expiresAt.getTime() > now.getTime();
}

/**
 * Authorizes an authenticated session user against required server-verified roles.
 * Never inspects client-supplied headers or payload role claims.
 */
export function hasRequiredRole(
  user: Pick<AuthenticatedSessionUser, "role"> | null | undefined,
  allowedRoles: readonly UserRole[]
): boolean {
  if (!user) return false;
  return allowedRoles.includes(user.role);
}
