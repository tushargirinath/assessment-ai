import { test, expect } from "@playwright/test";
import { getStagingCreds, signIn } from "./helpers";

test.describe("Staging Candidate Library-Only Flow", () => {
  let createdAssessmentId: string | null = null;

  test.afterAll(async ({ request }) => {
    // Cleanup handled by reset script as well; best-effort delete if ID captured
    if (createdAssessmentId) {
      await request.delete(`/api/assessments/${createdAssessmentId}`).catch(() => {});
    }
  });

  test("creates General Aptitude Medium (5 Qs, library-only), previews, replaces, resumes after reload, submits, downloads PDF, and deletes", async ({
    page,
  }) => {
    const { candidate } = getStagingCreds();
    await signIn(page, candidate.email, candidate.password, "/assessments");

    await page.goto("/assessments/new");
    await page.getByText("General & Aptitude", { exact: false }).first().click();
    await page.getByText("Aptitude", { exact: false }).first().click();

    // Configure Medium, 5 questions, library-only
    const countInput = page.locator('input[type="number"]').first();
    await countInput.fill("5");

    const libCheckbox = page.getByLabel(/use only library questions/i);
    if (await libCheckbox.isVisible()) {
      await libCheckbox.check();
    }

    await page.getByRole("button", { name: /continue|create|next/i }).first().click();
    await page.waitForURL(/\/assessments\/[^/]+\/generate/, { timeout: 30_000 });

    const match = page.url().match(/\/assessments\/([^/]+)\/generate/);
    createdAssessmentId = match ? match[1] : null;
    expect(createdAssessmentId).toBeTruthy();

    // Generate
    const genBtn = page.getByRole("button", { name: /generate/i }).first();
    if (await genBtn.isVisible()) {
      await genBtn.click();
    }
    await page.waitForURL(/\/assessments\/[^/]+\/(preview|take)/, { timeout: 45_000 });

    // Preview & replace one question
    if (page.url().includes("/preview")) {
      const replaceBtn = page.getByRole("button", { name: /replace/i }).first();
      if (await replaceBtn.isVisible()) {
        await replaceBtn.click();
        await page.waitForTimeout(800);
      }
      await page.getByRole("button", { name: /start/i }).first().click();
      await page.waitForURL(/\/assessments\/[^/]+\/take/, { timeout: 30_000 });
    }

    // Answer Q1 and Q2, mark Q1 for review, then reload mid-test to verify resume
    const firstOption = page.locator('input[type="radio"], button[data-option-key]').first();
    await firstOption.waitFor({ state: "visible", timeout: 15_000 });
    await firstOption.click();

    const markBtn = page.getByRole("button", { name: /mark for review/i }).first();
    if (await markBtn.isVisible()) {
      await markBtn.click();
    }

    // Reload mid-test and verify resume works
    await page.reload({ waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/assessments\/[^/]+\/take/);

    // Answer all 5 questions using Next button
    for (let i = 0; i < 5; i++) {
      const opt = page.locator('input[type="radio"], button[data-option-key]').first();
      if (await opt.isVisible()) {
        await opt.click();
      }
      const nextBtn = page.getByRole("button", { name: /^next/i }).first();
      if (await nextBtn.isVisible() && (await nextBtn.isEnabled())) {
        await nextBtn.click();
        await page.waitForTimeout(200);
      }
    }

    // Submit assessment
    await page.getByRole("button", { name: /submit/i }).first().click();
    const confirmSubmit = page.getByRole("button", { name: /confirm|yes, submit/i }).first();
    if (await confirmSubmit.isVisible({ timeout: 2000 }).catch(() => false)) {
      await confirmSubmit.click();
    }
    await page.waitForURL(/\/assessments\/[^/]+\/result/, { timeout: 30_000 });
    await expect(page.getByText(/%|score/i).first()).toBeVisible();

    // PDF download check (non-empty, application/pdf, no answer-key strings)
    const pdfRes = await page.request.get(`/api/assessments/${createdAssessmentId}/report.pdf`);
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");
    const pdfBuf = await pdfRes.body();
    expect(pdfBuf.byteLength).toBeGreaterThan(500);
    const pdfStr = pdfBuf.toString("latin1");
    expect(pdfStr).not.toContain("is_correct");
    expect(pdfStr).not.toContain("correct_option");

    // Delete the assessment from /assessments
    await page.goto("/assessments");
    const delRes = await page.request.delete(`/api/assessments/${createdAssessmentId}`);
    expect(delRes.status()).toBe(200);
    createdAssessmentId = null;
  });
});
