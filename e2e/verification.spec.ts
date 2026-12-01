import { test, expect } from "@playwright/test";

test.describe("Assessment AI End-to-End & Regression Verification", () => {
  test("Zero-Leak Check: API endpoints never expose reference solutions or hidden test details", async ({
    request,
  }) => {
    // Check that unauthorized or public calls return proper status without data leakage
    const res = await request.get("/api/assessments/asmt_benchmark_1/preview");
    // Should be 401 or 404, never 200 leaking secret fields
    expect([401, 404]).toContain(res.status());

    const bodyText = await res.text();
    expect(bodyText).not.toContain("referenceSolution");
    expect(bodyText).not.toContain("HIDDEN");
  });

  test("Login and Navigation UI follows White-and-Blue SaaS Design (No Serifs)", async ({
    page,
  }) => {
    await page.goto("/login");

    // Check that page loads
    await expect(page.locator("text=Assessment AI")).toBeVisible();

    // Verify font is Inter/sans and not Playfair Display or serif
    const heading = page.locator("text=Assessment AI").first();
    const fontFamily = await heading.evaluate((el) =>
      window.getComputedStyle(el).getPropertyValue("font-family")
    );
    expect(fontFamily.toLowerCase()).not.toContain("playfair");
  });

  test("Top bar and layout styling consistency", async ({ page }) => {
    await page.goto("/login");
    // Verify pure white background or surface styling
    const bodyBg = await page.evaluate(() =>
      window.getComputedStyle(document.body).getPropertyValue("background-color")
    );
    expect(["rgb(255, 255, 255)", "rgb(248, 250, 255)"]).toContain(bodyBg);
  });
});
