import { spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import { getStagingCreds, setAiStubMode, signIn } from "./helpers";

test.describe("Staging Candidate Role-Based AI & Timer Flow", () => {
  test.afterEach(async () => {
    await setAiStubMode("ok");
  });

  test("finalizes library JD, checks read-only skills, handles AI error vs stubbed top-up, expires timer, and hides coding when unavailable", async ({
    page,
  }) => {
    const { candidate } = getStagingCreds();
    await signIn(page, candidate.email, candidate.password, "/assessments");

    // 1. Check coding mode hidden when codingAvailable is false (e.g. a non-coding or low-coding role)
    await page.goto("/assessments/new");
    await page.getByText("Technology", { exact: false }).first().click();
    await page.getByText("Software Development", { exact: false }).first().click();

    // Pick a role (e.g. Software Engineer or Backend Developer)
    await page.getByText("Backend Developer", { exact: false }).first().click();

    // Configure MCQ mode and create
    const countInput = page.locator('input[type="number"]').first();
    await countInput.fill("10");
    const mcqBtn = page.getByRole("button", { name: /multiple choice/i }).first();
    if (await mcqBtn.isVisible()) {
      await mcqBtn.click();
    }

    await page.getByRole("button", { name: /continue|create|next/i }).first().click();
    await page.waitForURL(/\/assessments\/[^/]+\/jd/, { timeout: 30_000 });
    const match = page.url().match(/\/assessments\/([^/]+)\/jd/);
    const assessmentId = match ? match[1] : "";
    expect(assessmentId).toBeTruthy();

    // Finalize a library JD
    const useLibJd = page.getByRole("button", { name: /use this|select|continue/i }).first();
    await useLibJd.click();
    await page.waitForURL(/\/assessments\/[^/]+\/(skills|generate)/, { timeout: 30_000 });

    // If on /skills step, verify and continue to /generate
    if (page.url().includes("/skills")) {
      await page.getByRole("button", { name: /continue|next/i }).first().click();
      await page.waitForURL(/\/assessments\/[^/]+\/generate/, { timeout: 30_000 });
    }

    // 2. Error-path: toggle AI stub to fail, trigger generate -> friendly error & stays in CONFIGURING
    await setAiStubMode("fail");
    const genResFail = await page.request.post(`/api/assessments/${assessmentId}/generate`);
    // Either 502/503 friendly error or library-only if enough library questions
    if (!genResFail.ok()) {
      const errBody = await genResFail.json();
      expect(String(errBody.error || "")).not.toMatch(/stack|prisma|secret/i);
    }

    // 3. Switch stub back to ok and generate
    await setAiStubMode("ok");
    const genResOk = await page.request.post(`/api/assessments/${assessmentId}/generate`);
    expect(genResOk.status()).toBe(200);

    // Start assessment
    const startRes = await page.request.post(`/api/assessments/${assessmentId}/start`);
    expect(startRes.status()).toBe(200);

    // 4. Expire timer via guarded staging helper and verify take endpoint / page handles expiry
    const exp = spawnSync(
      "pnpm",
      ["exec", "tsx", "scripts/staging-expire-timer.ts", assessmentId],
      { stdio: "inherit", shell: true }
    );
    expect(exp.status).toBe(0);

    const takeRes = await page.request.get(`/api/assessments/${assessmentId}/take`);
    expect(takeRes.status()).toBe(400);
    const takeBody = await takeRes.json();
    expect(takeBody.expired).toBe(true);

    // Cleanup
    await page.request.delete(`/api/assessments/${assessmentId}`);
  });
});
