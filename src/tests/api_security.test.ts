import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DELETE as authDelete, POST as authPost } from "@/app/api/auth/route";
import { POST as demoResetPost } from "@/app/api/demo/reset/route";
import { POST as procurementPost } from "@/app/api/procurement/route";
import { POST as redistributionPost } from "@/app/api/redistribution/route";
import { POST as routesPost } from "@/app/api/routes/route";
import { parseBoundedJson } from "@/lib/api-helpers";
import { type AuthenticatedSessionUser } from "@/lib/auth";
import { resetRateLimiter } from "@/lib/rate-limit";

const mockSessionState = vi.hoisted(() => ({
  user: null as AuthenticatedSessionUser | null,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () =>
      mockSessionState.user ? { value: "mock-session-token" } : undefined,
  })),
}));

const mockResetSeed = vi.hoisted(() =>
  vi.fn(async () => ({
    facilitiesCount: 12,
    medicinesCount: 48,
    batchesCount: 190,
    consumptionRecordsCount: 16835,
    routesCount: 132,
    stockoutPredictionsCount: 185,
    transferProposalsCount: 58,
    procurementCount: 185,
  }))
);

vi.mock("@/lib/session-store", () => ({
  resolveAuthenticatedUser: vi.fn(async () => mockSessionState.user),
  createServerSession: vi.fn(),
  revokeServerSession: vi.fn(async () => undefined),
}));

vi.mock("@/database/seed", () => ({
  resetAndSeedSyntheticDataset: mockResetSeed,
}));

function makeAnalystUser(): AuthenticatedSessionUser {
  return {
    userId: 2,
    email: "analyst@medrelay.local",
    fullName: "Analyst",
    role: "ANALYST",
    sessionId: 10,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

function makeAdminUser(): AuthenticatedSessionUser {
  return {
    userId: 1,
    email: "admin@medrelay.local",
    fullName: "Admin",
    role: "ADMIN",
    sessionId: 11,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

describe("Mutating API authorization, CSRF, bounded payload & rate limits", () => {
  afterEach(() => {
    mockSessionState.user = null;
    resetRateLimiter();
    vi.clearAllMocks();
  });

  it("blocks unauthenticated, cross-origin, ANALYST, and oversized calls on /api/redistribution", async () => {
    const crossOrigin = await redistributionPost(
      new NextRequest("http://localhost:3000/api/redistribution", {
        method: "POST",
        headers: { origin: "https://evil.example" },
        body: "{}",
      })
    );
    expect(crossOrigin.status).toBe(403);

    const unauth = await redistributionPost(
      new NextRequest("http://localhost:3000/api/redistribution", {
        method: "POST",
        body: "{}",
      })
    );
    expect(unauth.status).toBe(401);

    mockSessionState.user = makeAnalystUser();
    const forbidden = await redistributionPost(
      new NextRequest("http://localhost:3000/api/redistribution", {
        method: "POST",
        body: "{}",
      })
    );
    expect(forbidden.status).toBe(403);

    mockSessionState.user = makeAdminUser();
    const oversized = await redistributionPost(
      new NextRequest("http://localhost:3000/api/redistribution", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "x".repeat(9000) }),
      })
    );
    expect(oversized.status).toBe(413);
  });

  it("enforces ADMIN authorization, 413 bound, empty body allowance, and 429 rate limits on /api/demo/reset", async () => {
    mockSessionState.user = makeAnalystUser();
    const forbidden = await demoResetPost(
      new NextRequest("http://localhost:3000/api/demo/reset", {
        method: "POST",
        body: "",
      })
    );
    expect(forbidden.status).toBe(403);

    mockSessionState.user = makeAdminUser();
    const oversized = await demoResetPost(
      new NextRequest("http://localhost:3000/api/demo/reset", {
        method: "POST",
        body: JSON.stringify({ reason: "r".repeat(5000) }),
      })
    );
    expect(oversized.status).toBe(413);

    for (let i = 0; i < 10; i++) {
      const okRes = await demoResetPost(
        new NextRequest("http://localhost:3000/api/demo/reset", {
          method: "POST",
          headers: { "x-real-ip": "198.51.100.10" },
          body: "",
        })
      );
      expect(okRes.status).toBe(200);
    }

    const throttled = await demoResetPost(
      new NextRequest("http://localhost:3000/api/demo/reset", {
        method: "POST",
        headers: { "x-real-ip": "198.51.100.10" },
        body: "",
      })
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces ADMIN auth and 429 rate limits on /api/procurement and /api/routes", async () => {
    const unauthProc = await procurementPost(
      new NextRequest("http://localhost:3000/api/procurement", {
        method: "POST",
        body: "{}",
      })
    );
    expect(unauthProc.status).toBe(401);

    mockSessionState.user = makeAdminUser();
    for (let i = 0; i < 10; i++) {
      // Missing facilities returns 400 or DB error if unseeded; test throttles cleanly after 10 calls
      await routesPost(
        new NextRequest("http://localhost:3000/api/routes", {
          method: "POST",
          headers: { "x-real-ip": "203.0.113.99" },
        })
      );
    }
    const routesLimited = await routesPost(
      new NextRequest("http://localhost:3000/api/routes", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.99" },
      })
    );
    expect(routesLimited.status).toBe(429);
    expect(routesLimited.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces CSRF and rate limiting on DELETE and malformed POST /api/auth", async () => {
    const crossOriginDelete = await authDelete(
      new NextRequest("http://localhost:3000/api/auth", {
        method: "DELETE",
        headers: { origin: "https://attacker.example" },
      })
    );
    expect(crossOriginDelete.status).toBe(403);

    for (let i = 0; i < 30; i++) {
      const res = await authDelete(
        new NextRequest("http://localhost:3000/api/auth", {
          method: "DELETE",
          headers: { "x-real-ip": "203.0.113.50" },
        })
      );
      expect(res.status).toBe(200);
    }
    const deleteThrottled = await authDelete(
      new NextRequest("http://localhost:3000/api/auth", {
        method: "DELETE",
        headers: { "x-real-ip": "203.0.113.50" },
      })
    );
    expect(deleteThrottled.status).toBe(429);

    const invalidPost = await authPost(
      new NextRequest("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.51" },
        body: "{bad-json",
      })
    );
    expect(invalidPost.status).toBe(400);
  });

  it("handles parseBoundedJson declared Content-Length and empty-body option accurately", async () => {
    const emptyAllowed = await parseBoundedJson(
      new NextRequest("http://localhost:3000/api/demo/reset", {
        method: "POST",
        body: "   ",
      }),
      1024,
      { allowEmpty: true }
    );
    expect(emptyAllowed.ok).toBe(true);
    if (emptyAllowed.ok) {
      expect(emptyAllowed.data).toEqual({});
    }

    const declaredHuge = await parseBoundedJson(
      new NextRequest("http://localhost:3000/api/ai", {
        method: "POST",
        headers: { "content-length": "99999" },
        body: "{}",
      }),
      2048
    );
    expect(declaredHuge.ok).toBe(false);
    if (!declaredHuge.ok) {
      expect(declaredHuge.response.status).toBe(413);
    }
  });
});
