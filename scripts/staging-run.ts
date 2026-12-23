import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { loadStagingEnv } from "@/lib/staging/guard";
import { startAiStub } from "../e2e/staging/ai-stub";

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
  throw new Error(`Timed out waiting for staging server at ${url}`);
}

async function main() {
  const mode = process.argv[2];
  const filterArgs = process.argv.slice(3);
  const { stagingRef } = loadStagingEnv();
  console.log(`[staging] Guard passed for staging ref: ${stagingRef}`);

  if (mode === "dev") {
    const res = spawnSync("pnpm", ["dev"], {
      stdio: "inherit",
      shell: true,
      env: process.env,
    });
    process.exit(res.status ?? 1);
  }

  if (mode !== "e2e") {
    console.error("Usage: tsx scripts/staging-run.ts <dev|e2e> [playwright filters...]");
    process.exit(1);
  }

  // Clean test history before running suites
  spawnSync("pnpm", ["exec", "tsx", "scripts/staging-reset-test-history.ts"], {
    stdio: "inherit",
    shell: true,
    env: process.env,
  });

  const secret = process.env.AI_SERVICE_SECRET?.trim() || "staging-stub-secret";
  const stub = await startAiStub(secret);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[staging] AI stub listening at ${stub.url}; starting next dev on ${baseUrl}`);

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    AI_SERVICE_URL: stub.url,
    AI_SERVICE_SECRET: secret,
    E2E_STAGING_AI_STUB_URL: stub.url,
    E2E_STAGING_BASE_URL: baseUrl,
    ADMIN_REQUIRE_MFA: "0",
  };

  const devProc = spawn("pnpm", ["exec", "next", "dev", "-p", String(port)], {
    stdio: "pipe",
    shell: true,
    env: childEnv,
  });

  let exitCode = 1;
  try {
    await waitForServer(baseUrl, 90_000);
    const pwArgs = ["exec", "playwright", "test", "-c", "playwright.staging.config.ts", ...filterArgs];
    const pw = spawnSync("pnpm", pwArgs, {
      stdio: "inherit",
      shell: true,
      env: childEnv,
    });
    exitCode = pw.status ?? 1;
  } finally {
    if (process.platform === "win32" && devProc.pid) {
      spawnSync("taskkill", ["/pid", String(devProc.pid), "/t", "/f"], { stdio: "ignore" });
    } else {
      devProc.kill("SIGTERM");
    }
    await stub.close();
    spawnSync("pnpm", ["exec", "tsx", "scripts/staging-reset-test-history.ts"], {
      stdio: "inherit",
      shell: true,
      env: process.env,
    });
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error("staging-run failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
