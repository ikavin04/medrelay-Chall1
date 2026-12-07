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

  // Desktop modal focus trap, Tab / Shift+Tab wrap, Escape close, and trigger restoration
  const triggerBtn = page.getByRole("button", { name: /Admin \/ Analyst Sign In/i });
  await triggerBtn.click();
  const dialog = page.getByRole("dialog", { name: /MEDRELAY Role Authentication/i });
  await expect(dialog).toBeVisible();
  await expect(page.locator("#login-email")).toBeFocused();

  // Shift+Tab from #login-email reaches first control (Close button), then wraps to last (Sign In)
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: /Close sign in dialog/i })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: /^Sign In$/i })).toBeFocused();

  // Tab from last focusable element wraps back to first (Close sign in dialog button)
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: /Close sign in dialog/i })).toBeFocused();

  // Escape dismisses modal and restores focus to original trigger button
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(triggerBtn).toBeFocused();

  // Automated WCAG AA contrast check on white-text teal buttons across Command Center
  const buttonContrastViolations = await page.evaluate(() => {
    function parseRgb(color: string): [number, number, number] | null {
      const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    }
    function luminance([r, g, b]: [number, number, number]): number {
      const [rs, gs, bs] = [r, g, b].map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * rs! + 0.7152 * gs! + 0.0722 * bs!;
    }
    const items = Array.from(document.querySelectorAll<HTMLElement>("button, a"))
      .filter((el) => el.getClientRects().length > 0);
    const bad: string[] = [];
    for (const el of items) {
      const style = window.getComputedStyle(el);
      if (style.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      const fg = parseRgb(style.color);
      const bg = parseRgb(style.backgroundColor);
      if (!fg || !bg) continue;
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (ratio < 4.5) {
        bad.push(`${el.textContent?.trim() ?? el.tagName}: ${ratio.toFixed(2)}`);
      }
    }
    return bad;
  });
  expect(buttonContrastViolations).toEqual([]);

  // Mobile viewport check (390x844): drawer traps focus only while open & restores on close
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const openMenuBtn = page.getByRole("button", { name: /Open navigation menu/i });
  await openMenuBtn.click();
  const closeMenuBtn = page.getByRole("button", { name: /Close navigation menu/i });
  await expect(closeMenuBtn).toBeFocused();

  // Shift+Tab from first item wraps to last item inside mobile drawer ("Sign In (Admin / Analyst)")
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: /Sign In \(Admin \/ Analyst\)/i })).toBeFocused();

  // Tab from last wraps back to first item ("Close navigation menu")
  await page.keyboard.press("Tab");
  await expect(closeMenuBtn).toBeFocused();

  // Escape closes drawer and restores focus to Open navigation menu button
  await page.keyboard.press("Escape");
  await expect(openMenuBtn).toBeFocused();

  // Open again and navigate cleanly without focus theft
  await openMenuBtn.click();
  await page.getByRole("link", { name: /Supply Network Map/i }).click();
  await expect(
    page.getByRole("heading", { name: /Supply Network Map/i })
  ).toBeVisible();

  expect(consoleErrors).toEqual([]);
});
