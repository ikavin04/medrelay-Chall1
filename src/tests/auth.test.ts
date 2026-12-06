import { describe, expect, it } from "vitest";
import {
  generateOpaqueSessionToken,
  hashPassword,
  hashSessionToken,
  hasRequiredRole,
  isSessionActive,
  verifyPassword,
} from "@/lib/auth";

describe("Server-side authentication & RBAC primitives", () => {
  it("hashes and verifies passwords with scrypt and unique salts", async () => {
    const hash1 = await hashPassword("SupplyAdmin!2026");
    const hash2 = await hashPassword("SupplyAdmin!2026");

    expect(hash1).not.toBe(hash2);
    expect(hash1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("SupplyAdmin!2026", hash1)).toBe(true);
    expect(await verifyPassword("WrongPassword!2026", hash1)).toBe(false);
  });

  it("generates opaque session tokens and hashes them deterministically", () => {
    const raw = generateOpaqueSessionToken();
    const secret = "test_secret_with_at_least_32_characters_here";
    const digest1 = hashSessionToken(raw, secret);
    const digest2 = hashSessionToken(raw, secret);

    expect(raw.length).toBeGreaterThanOrEqual(32);
    expect(digest1).toBe(digest2);
    expect(digest1).not.toBe(raw);
    expect(digest1).toHaveLength(64);
  });

  it("enforces session expiration and revocation checks", () => {
    const future = new Date(Date.now() + 60_000);
    const past = new Date(Date.now() - 60_000);

    expect(isSessionActive({ expiresAt: future, revokedAt: null })).toBe(true);
    expect(isSessionActive({ expiresAt: past, revokedAt: null })).toBe(false);
    expect(isSessionActive({ expiresAt: future, revokedAt: new Date() })).toBe(
      false
    );
  });

  it("enforces server-derived RBAC role checks", () => {
    expect(hasRequiredRole(null, ["ADMIN"])).toBe(false);
    expect(hasRequiredRole({ role: "ANALYST" }, ["ADMIN"])).toBe(false);
    expect(hasRequiredRole({ role: "ANALYST" }, ["ADMIN", "ANALYST"])).toBe(
      true
    );
    expect(hasRequiredRole({ role: "ADMIN" }, ["ADMIN"])).toBe(true);
  });
});
