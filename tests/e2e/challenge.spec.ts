import { expect, test } from "@playwright/test";

try {
  process.loadEnvFile?.();
} catch {
  // Optional when running against external URL with explicit env vars
}

const ADMIN_EMAIL = "admin@medrelay.local";
const ADMIN_PASS = process.env.DEMO_ADMIN_PASSWORD;
const ANALYST_EMAIL = "analyst@medrelay.local";
const ANALYST_PASS = process.env.DEMO_ANALYST_PASSWORD;

function requireConfiguredE2ECredentials(): {
  adminPass: string;
  analystPass: string;
} {
  if (!ADMIN_PASS || !ANALYST_PASS) {
    throw new Error(
      "Playwright E2E requires DEMO_ADMIN_PASSWORD and DEMO_ANALYST_PASSWORD to be set in environment or .env."
    );
  }
  return { adminPass: ADMIN_PASS, analystPass: ANALYST_PASS };
}

test.describe("MEDRELAY End-to-End Challenge Scenario & All 10 Screens", () => {
  test("verifies all 10 screens render without console errors and enforces RBAC + full Medicine X challenge approval workflow", async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000);
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    const { adminPass, analystPass } = requireConfiguredE2ECredentials();

    // 0. Health check
    const healthRes = await request.get("/api/health");
    expect(healthRes.ok()).toBe(true);
    const health = await healthRes.json();
    expect(health.ready).toBe(true);

    // 1. Ensure clean baseline dataset (only reset upfront if not already at initial state)
    let dashRes = await request.get("/api/dashboard");
    if (!dashRes.ok()) {
      await page.waitForTimeout(2000);
      dashRes = await request.get("/api/dashboard");
    }
    expect(dashRes.ok()).toBe(true);
    const dashBefore = await dashRes.json();
    const alreadyBaseline =
      dashBefore?.challengeHighlight?.usableInventory === 5 &&
      dashBefore?.challengeHighlight?.proposalStatus === "pending";
    if (!alreadyBaseline) {
      const loginRes = await request.post("/api/auth", {
        data: { email: ADMIN_EMAIL, password: adminPass },
      });
      expect(loginRes.ok()).toBe(true);
      const resetRes = await request.post("/api/demo/reset", {
        data: { reason: "Playwright E2E baseline reset" },
        timeout: 120_000,
      });
      expect(resetRes.ok()).toBe(true);
      await request.delete("/api/auth");
    }

    // 2. Command Center: verify Facility A Medicine X ~4-day critical spotlight
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Executive Supply Command Center/i })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /Facility A.*Medicine X/i })
    ).toBeVisible();
    await expect(page.getByText(/Usable Stock:\s*5 units/i)).toBeVisible();

    // 3. Visit Facility Management & Medicine Inventory (verify MED-X exists)
    await page.goto("/facilities");
    await expect(page.getByText("FAC-A").first()).toBeVisible();
    await expect(page.getByText("FAC-B").first()).toBeVisible();

    await page.goto("/inventory");
    await page.getByLabel(/Search SKU or Medicine Name/i).fill("MED-X");
    await expect(
      page.getByText("Medicine X (Ceftriaxone Sodium)").first()
    ).toBeVisible();

    // 4. Predictive Analytics: inspect FAC-A MED-X ~4-day coverage & critical classification
    await page.goto("/analytics");
    await expect(
      page.getByRole("heading", { name: /Predictive Stockout Intelligence/i })
    ).toBeVisible();
    const medXRow = page
      .locator("tr")
      .filter({ hasText: "FAC-A" })
      .filter({ hasText: "MED-X" })
      .first();
    await expect(medXRow).toBeVisible();
    await medXRow.getByRole("button", { name: /Inspect/i }).click();
    await expect(
      page.getByText(/Why classified as CRITICAL risk/i)
    ).toBeVisible();

    // 5. Expiry Intelligence: verify approaching expiry batches (BX-B-EXP18)
    await page.goto("/expiry");
    await expect(page.getByText("BX-B-EXP18")).toBeVisible();

    // 6. AI Decision Intelligence: verify grounded AI explanation (live Gemini or deterministic fallback)
    await page.goto("/ai-insights");
    await expect(
      page.getByText(/Verified Supporting Facts/i)
    ).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/Facility B|FAC-B/i).first()).toBeVisible();

    // 7. Supply Network Map: verify facility markers & routes
    await page.goto("/network-map");
    await expect(
      page.getByRole("img", { name: /Geospatial Supply Network Map/i })
    ).toBeVisible();

    // 8. Verify ANALYST cannot perform admin actions
    const analystLogin = await request.post("/api/auth", {
      data: { email: ANALYST_EMAIL, password: analystPass },
    });
    expect(analystLogin.ok()).toBe(true);
    const redBefore = await (await request.get("/api/redistribution")).json();
    const medXProposal = redBefore.proposals.find(
      (p: {
        sourceFacilityCode: string;
        destinationFacilityCode: string;
        medicineSku: string;
      }) =>
        p.sourceFacilityCode === "FAC-B" &&
        p.destinationFacilityCode === "FAC-A" &&
        p.medicineSku === "MED-X"
    );
    expect(medXProposal).toBeDefined();

    const forbiddenAttempt = await request.post("/api/redistribution", {
      data: {
        proposalId: medXProposal.id,
        action: "approve",
        reason: "Analyst should be blocked.",
      },
    });
    expect(forbiddenAttempt.status()).toBe(403);
    await request.delete("/api/auth");

    // 9. Authenticate as ADMIN via UI Sign-In Modal on Redistribution Planner
    await page.goto("/redistribution");
    await page.getByRole("button", { name: /Admin \/ Analyst Sign In/i }).click();
    await page.getByLabel(/Email Address/i).fill(ADMIN_EMAIL);
    await page.getByLabel(/Password/i).fill(adminPass);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Sign In$/i })
      .click();

    await expect(page.getByText(/ROLE: ADMIN/i)).toBeVisible();

    // 10. Approve the FAC-B -> FAC-A MED-X simulated transfer via UI
    const proposalCard = page
      .locator("article")
      .filter({ hasText: medXProposal.proposalCode });
    await expect(proposalCard).toBeVisible();
    await proposalCard.getByRole("button", { name: /Approve Transfer/i }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Confirm Decision/i })
      .click();

    await expect(
      page.getByText(new RegExp(`${medXProposal.proposalCode} approved`, "i"))
    ).toBeVisible({ timeout: 60_000 });

    // 11. Verify duplicate approval is rejected safely via authenticated browser session (409 Conflict)
    const dupRes = await page.request.post("/api/redistribution", {
      data: {
        proposalId: medXProposal.id,
        action: "approve",
        reason: "Duplicate E2E approval test.",
      },
    });
    expect(dupRes.status()).toBe(409);

    // 12. Verify Procurement Planner updated cleanly
    await page.goto("/procurement");
    await expect(
      page.getByRole("heading", { name: /Procurement Intelligence Planner/i })
    ).toBeVisible();

    // 13. Verify Audit Center shows APPROVE_TRANSFER and transfer_out / transfer_in movements
    await page.goto("/audit");
    await expect(page.getByText("APPROVE_TRANSFER").first()).toBeVisible();
    await expect(page.getByText("transfer_out").first()).toBeVisible();
    await expect(page.getByText("transfer_in").first()).toBeVisible();

    // 14. Verify Dashboard recalculation (FAC-A MED-X no longer in critical 5-unit alert)
    await page.goto("/");
    await expect(page.getByText(/Usable Stock:\s*5 units/i)).toHaveCount(0);

    // 15. Reset demo data cleanly via UI button so environment ends in clean initial demo state
    await page.goto("/audit");
    await page.getByRole("button", { name: /Reset Demo Data/i }).click();
    await expect(
      page.getByText(/restored to initial baseline/i)
    ).toBeVisible({ timeout: 90_000 });

    expect(consoleErrors).toEqual([]);
  });
});
