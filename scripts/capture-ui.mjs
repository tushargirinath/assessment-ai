import { chromium } from "@playwright/test";
import fs from "fs";
import path from "path";

const outDir = path.resolve(process.cwd(), "docs/ui-screenshots");
if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

async function capture() {
  const browser = await chromium.launch({ headless: true });

  const viewports = [
    { name: "desktop-1280", width: 1280, height: 800 },
    { name: "wide-1920", width: 1920, height: 1080 },
    { name: "mobile-375", width: 375, height: 667 },
  ];

  const routes = [
    { path: "/", filename: "home" },
    { path: "/assessments/new", filename: "new-assessment" },
    { path: "/login", filename: "login" },
  ];

  for (const vp of viewports) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
    });
    const page = await context.newPage();

    for (const route of routes) {
      try {
        await page.goto(`http://localhost:3000${route.path}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(1000);
        const screenshotPath = path.join(outDir, `${route.filename}-${vp.name}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: false });
        console.log(`Captured: ${screenshotPath}`);
      } catch (err) {
        console.error(`Error on ${route.path} (${vp.name}):`, err.message);
      }
    }
    await context.close();
  }

  await browser.close();
  console.log("All screenshots captured successfully.");
}

capture().catch(console.error);
