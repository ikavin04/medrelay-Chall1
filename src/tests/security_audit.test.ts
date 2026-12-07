import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, resetRateLimiter } from "@/lib/rate-limit";
import { getCorsHeaders } from "@/lib/security";

describe("Security headers, production CORS & rate limiter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetRateLimiter();
  });

  it("excludes localhost CORS origins in production and allows configured origin + DELETE", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOWED_ORIGIN", "https://medrelay-chall1.vercel.app");

    const prodAllowed = getCorsHeaders("https://medrelay-chall1.vercel.app");
    expect(prodAllowed["Access-Control-Allow-Origin"]).toBe(
      "https://medrelay-chall1.vercel.app"
    );
    expect(prodAllowed["Access-Control-Allow-Methods"]).toContain("DELETE");
    expect(prodAllowed["X-Frame-Options"]).toBe("DENY");
    expect(prodAllowed["X-Content-Type-Options"]).toBe("nosniff");

    const localhostInProd = getCorsHeaders("http://localhost:3000");
    expect(localhostInProd["Access-Control-Allow-Origin"]).toBeUndefined();
  });

  it("allows localhost CORS origin during local development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const devHeaders = getCorsHeaders("http://localhost:3000");
    expect(devHeaders["Access-Control-Allow-Origin"]).toBe(
      "http://localhost:3000"
    );
  });

  it("enforces rate limits and returns retryAfterSeconds when exhausted", () => {
    expect(checkRateLimit("audit-test:1", 2, 60_000).allowed).toBe(true);
    expect(checkRateLimit("audit-test:1", 2, 60_000).allowed).toBe(true);
    const blocked = checkRateLimit("audit-test:1", 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});
