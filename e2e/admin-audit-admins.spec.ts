import { test, expect } from "@playwright/test";

test.describe("Admin Audit, Admins & Security (signed out)", () => {
  test("redirects signed-out /admin/audit to /login", async ({ page }) => {
    await page.goto("/admin/audit");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Faudit/);
  });

  test("redirects signed-out /admin/admins to /login", async ({ page }) => {
    await page.goto("/admin/admins");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fadmins/);
  });

  test("redirects signed-out /admin/security/setup to /login", async ({ page }) => {
    await page.goto("/admin/security/setup");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fsecurity%2Fsetup/);
  });
});
