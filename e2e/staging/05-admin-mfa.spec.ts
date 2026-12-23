import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { test, expect } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { getStagingCreds } from "./helpers";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

async function waitForServer(url: string, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/login`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for MFA server at ${url}`);
}

test.describe("Staging Admin MFA Enforcement (ADMIN_REQUIRE_MFA=1)", () => {
  test("enrolls TOTP, requires aal2 on re-login, blocks admin APIs at aal1, rejects wrong code, and verifies valid code", async ({
    browser,
  }) => {
    const port = await getFreePort();
    const mfaUrl = `http://127.0.0.1:${port}`;
    const proc = spawn("pnpm", ["exec", "next", "dev", "-p", String(port)], {
      stdio: "pipe",
      shell: true,
      env: { ...process.env, ADMIN_REQUIRE_MFA: "1" },
    });

    const { adminAdd } = getStagingCreds();
    let enrolledFactorId: string | null = null;
    const context = await browser.newContext({ baseURL: mfaUrl });
    const page = await context.newPage();

    try {
      await waitForServer(mfaUrl, 90_000);

      // 1. Sign in as adminAdd
      await page.goto("/login");
      await page.locator('input[type="email"]').fill(adminAdd.email);
      await page.locator('input[type="password"]').fill(adminAdd.password);
      await page.getByRole("button", { name: /sign in/i }).click();
      await page.waitForURL(/\/assessments|\/admin/, { timeout: 30_000 });

      // 2. Visit /admin -> redirected to /admin/security/setup (no loop)
      await page.goto("/admin");
      await page.waitForURL(/\/admin\/security\/setup/, { timeout: 20_000 });

      // 3. Enroll TOTP factor via server API (never log secret)
      const enrollRes = await page.request.post("/api/admin/security/enroll", {
        data: { friendlyName: "E2E Staging TOTP" },
      });
      expect(enrollRes.status()).toBe(200);
      const enrollJson = await enrollRes.json();
      enrolledFactorId = enrollJson.factorId;
      const totpSecret = enrollJson.secret;
      expect(enrolledFactorId).toBeTruthy();
      expect(totpSecret).toBeTruthy();

      const totp = new OTPAuth.TOTP({
        algorithm: "SHA1",
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(totpSecret),
      });

      // Verify initial enrollment
      const verifyEnrollRes = await page.request.post("/api/admin/security/verify", {
        data: { factorId: enrolledFactorId, code: totp.generate() },
      });
      expect(verifyEnrollRes.status()).toBe(200);

      // Now /admin loads
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin$/);

      // 4. Sign out and sign back in -> aal1 must redirect to /admin/security/verify
      await page.request.post("/auth/signout");
      await context.clearCookies();

      await page.goto("/login");
      await page.locator('input[type="email"]').fill(adminAdd.email);
      await page.locator('input[type="password"]').fill(adminAdd.password);
      await page.getByRole("button", { name: /sign in/i }).click();
      await page.waitForURL(/\/assessments|\/admin/, { timeout: 30_000 });

      await page.goto("/admin");
      await page.waitForURL(/\/admin\/security\/verify/, { timeout: 20_000 });

      // Admin APIs must return 401 with MFA required before verification
      const preVerifyApi = await page.request.get("/api/admin/categories");
      expect(preVerifyApi.status()).toBe(401);

      // 5. Wrong code is rejected
      const wrongRes = await page.request.post("/api/admin/security/verify", {
        data: { factorId: enrolledFactorId, code: "000000" },
      });
      expect(wrongRes.status()).toBeGreaterThanOrEqual(400);

      // 6. Valid code succeeds and grants access to /admin
      const okRes = await page.request.post("/api/admin/security/verify", {
        data: { factorId: enrolledFactorId, code: totp.generate() },
      });
      expect(okRes.status()).toBe(200);

      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin$/);

      // Clean up enrolled factor at aal2
      await page.request.delete(`/api/admin/security/factors/${enrolledFactorId}`);
      enrolledFactorId = null;
    } finally {
      await context.close();
      if (process.platform === "win32" && proc.pid) {
        spawnSync("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" });
      } else {
        proc.kill("SIGTERM");
      }
    }
  });
});
