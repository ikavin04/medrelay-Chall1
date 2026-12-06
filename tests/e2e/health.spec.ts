import { expect, test } from "@playwright/test";

test("Health endpoint and Command Center load cleanly without console errors", async ({
  page,
  request,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  const healthRes = await request.get("/api/health");
  expect(healthRes.ok()).toBe(true);
  const body = await healthRes.json();
  expect(body.service).toBe("medrelay");
  expect(body.status).toBe("healthy");
  expect(body.ready).toBe(true);
  expect(body.configuration).toBeDefined();

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Executive Supply Command Center/i })
  ).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
