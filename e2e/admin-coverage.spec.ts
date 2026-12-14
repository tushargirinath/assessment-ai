import { test, expect } from "@playwright/test";

test.describe("Admin Coverage (signed out)", () => {
  test("redirects signed-out /admin/coverage to /login", async ({ page }) => {
    await page.goto("/admin/coverage");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fcoverage/);
  });
});
