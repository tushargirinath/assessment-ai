import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { getStagingCreds, signIn } from "./helpers";

const ADMIN_ROUTES = [
  { name: "dashboard", path: "/admin" },
  { name: "coverage", path: "/admin/coverage" },
  { name: "categories", path: "/admin/categories" },
  { name: "job-titles", path: "/admin/job-titles" },
  { name: "skills", path: "/admin/skills" },
  { name: "questions", path: "/admin/questions" },
  { name: "questions-new", path: "/admin/questions/new" },
  { name: "questions-generate", path: "/admin/questions/generate" },
  { name: "imports", path: "/admin/imports" },
  { name: "audit", path: "/admin/audit" },
  { name: "admins", path: "/admin/admins" },
  { name: "security-setup", path: "/admin/security/setup" },
];

test.describe("Admin Visual & Accessibility Capture", () => {
  test("captures 1440px and 1024px screenshots into docs/ui-screenshots/admin-after and passes axe", async ({
    page,
  }) => {
    const creds = getStagingCreds();
    await signIn(page, creds.adminFull.email, creds.adminFull.password);

    const outDir = path.join(process.cwd(), "docs", "ui-screenshots", "admin-after");
    fs.mkdirSync(outDir, { recursive: true });

    for (const width of [1440, 1024]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 768 });
      for (const route of ADMIN_ROUTES) {
        await page.goto(route.path);
        await page.waitForLoadState("networkidle");
        await page.screenshot({
          path: path.join(outDir, `${route.name}-${width}.png`),
          fullPage: true,
        });
        if (width === 1440) {
          const axe = await new AxeBuilder({ page }).analyze();
          const seriousOrCritical = axe.violations.filter(
            (v) => v.impact === "serious" || v.impact === "critical"
          );
          expect(seriousOrCritical, `Axe violations on ${route.path}`).toEqual([]);
        }
      }
    }
  });
});
