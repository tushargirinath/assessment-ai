import { test, expect } from "@playwright/test";

test.describe("Admin Access & Shell", () => {
  test("signed-out request to /admin redirects to /login", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin/);
  });

  test("signed-out request to /api/admin/me returns 401", async ({ request }) => {
    const res = await request.get("/api/admin/me");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/categories redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/categories");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fcategories/);
  });

  test("signed-out request to /api/admin/categories returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/categories");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/job-titles redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/job-titles");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fjob-titles/);
  });

  test("signed-out request to /api/admin/job-titles returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/job-titles");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/skills redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/skills");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fskills/);
  });

  test("signed-out request to /api/admin/skills returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/skills");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/job-titles/test/job-descriptions/new redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/job-titles/test/job-descriptions/new");
    await expect(page).toHaveURL(/\/login/);
  });

  test("signed-out request to /api/admin/ai/budget returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/ai/budget");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/questions redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/questions");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fquestions/);
  });

  test("signed-out request to /api/admin/questions returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/questions");
    expect(res.status()).toBe(401);
  });

  test("signed-out request to /admin/imports redirects to /login", async ({
    page,
  }) => {
    await page.goto("/admin/imports");
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin%2Fimports/);
  });

  test("signed-out request to /api/admin/imports returns 401", async ({
    request,
  }) => {
    const res = await request.get("/api/admin/imports");
    expect(res.status()).toBe(401);
  });

  test("authenticated admin sees Admin Console dashboard and role badge", async ({
    page,
  }) => {
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    test.skip(!email || !password, "E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD not set");

    await page.goto("/login");
    await page.getByLabel(/email/i).fill(email!);
    await page.getByLabel(/password/i).fill(password!);
    await page.getByRole("button", { name: /sign in/i }).click();

    await page.waitForURL(/\/assessments/);
    await page.goto("/admin");

    await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
    await expect(page.getByText(/Full admin|Add-only admin/)).toBeVisible();

    await page.goto("/admin/categories");
    await expect(
      page.getByRole("heading", { name: "Categories and areas" })
    ).toBeVisible();
  });
});
