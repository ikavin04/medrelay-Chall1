import { expect, test } from "@playwright/test";

test("Keyboard navigation, semantic landmarks, and mobile responsiveness work without console errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  // Desktop keyboard focus check on skip link & navigation landmark
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.keyboard.press("Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveText(/Skip to main content/i);
  await expect(page.getByRole("navigation", { name: /MEDRELAY Modules/i })).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();

  // Mobile viewport check (390x844): drawer toggle opens and navigates cleanly
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Open navigation menu/i }).click();
  await page.getByRole("link", { name: /Supply Network Map/i }).click();
  await expect(
    page.getByRole("heading", { name: /Supply Network Map/i })
  ).toBeVisible();

  expect(consoleErrors).toEqual([]);
});
