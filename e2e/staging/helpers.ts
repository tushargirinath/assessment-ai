import { expect, type Page } from "@playwright/test";

export function makeRunId(): string {
  return `e2e-${Date.now().toString(36)}`;
}

export function getStagingCreds() {
  const candidateEmail = process.env.E2E_CANDIDATE_EMAIL || "";
  const candidatePassword = process.env.E2E_CANDIDATE_PASSWORD || "";
  const adminFullEmail = process.env.E2E_ADMIN_FULL_EMAIL || "";
  const adminFullPassword = process.env.E2E_ADMIN_FULL_PASSWORD || "";
  const adminAddEmail = process.env.E2E_ADMIN_ADD_EMAIL || "";
  const adminAddPassword = process.env.E2E_ADMIN_ADD_PASSWORD || "";

  if (!candidateEmail || !candidatePassword || !adminFullEmail || !adminFullPassword || !adminAddEmail || !adminAddPassword) {
    throw new Error("Missing staging test credentials in .env.staging.local. Run scripts/staging-create-users.ts first.");
  }

  return {
    candidate: { email: candidateEmail, password: candidatePassword },
    adminFull: { email: adminFullEmail, password: adminFullPassword },
    adminAdd: { email: adminAddEmail, password: adminAddPassword },
  };
}

export async function signIn(
  page: Page,
  email: string,
  password: string,
  expectedPathPrefix = "/assessments"
) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((url) => url.pathname.startsWith(expectedPathPrefix), {
    timeout: 30_000,
  });
}

export async function setAiStubMode(mode: "ok" | "fail") {
  const stubUrl = process.env.E2E_STAGING_AI_STUB_URL;
  const secret = process.env.AI_SERVICE_SECRET || "staging-stub-secret";
  if (!stubUrl) throw new Error("E2E_STAGING_AI_STUB_URL is not set");
  const res = await fetch(`${stubUrl}/__stub/mode`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AI-Secret": secret,
    },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}
