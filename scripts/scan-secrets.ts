import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface SecretFinding {
  location: string;
  pattern: string;
  preview: string;
}

export const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  {
    name: "JWT",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  },
  {
    name: "PostgresURIWithPassword",
    re: /postgres(?:ql)?:\/\/[^:\s]+:[^@\s[\]]{3,}@[^\s"']+/gi,
  },
  {
    name: "OpenAIOrRouterKey",
    re: /\bsk-(?:or-v1-|proj-)?[A-Za-z0-9_-]{20,}/g,
  },
  {
    name: "XaiKey",
    re: /\bxai-[A-Za-z0-9_-]{16,}/g,
  },
  {
    name: "SupabaseServiceRoleKey",
    re: /SUPABASE_SERVICE_ROLE_KEY\s*=\s*["']?([A-Za-z0-9._-]{20,})/g,
  },
  {
    name: "PrivateKey",
    re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  },
];

function isSafePlaceholder(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    lower.includes("[your-") ||
    lower.includes("your-") ||
    lower.includes("example") ||
    lower.includes("dummy") ||
    lower.includes("change-me") ||
    lower.includes("test-secret")
  );
}

function redact(val: string): string {
  return `${val.slice(0, 4)}...(len=${val.length})`;
}

export function scanTextForSecrets(
  text: string,
  location: string
): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const p of SECRET_PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const val = m[1] || m[0];
      if (isSafePlaceholder(val)) continue;
      findings.push({
        location,
        pattern: p.name,
        preview: redact(val),
      });
    }
  }
  return findings;
}

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "venv",
  ".pnpm-store",
  "test-results",
  "playwright-report",
]);

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

export function scanWorkingTree(root = "."): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const file of walkFiles(root)) {
    const base = path.basename(file);
    if (base.startsWith(".env") && base !== ".env.example") continue;
    // Skip the scanner and its unit test definitions
    const norm = file.replaceAll("\\", "/");
    if (norm.endsWith("scripts/scan-secrets.ts") || norm.endsWith("tests/security-guards.test.ts") || norm.endsWith("tests/zero-leak.test.ts")) {
      continue;
    }
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) continue;
    findings.push(...scanTextForSecrets(buf.toString("utf8"), norm));
  }
  return findings;
}

export function scanGitHistory(): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const log = execFileSync("git", ["log", "-p", "--all", "--no-color"], {
    encoding: "utf8",
    maxBuffer: 100 * 1024 * 1024,
  });

  let commit = "";
  let file = "";
  for (const line of log.split("\n")) {
    if (line.startsWith("commit ")) {
      commit = line.slice(7, 15);
    } else if (line.startsWith("+++ b/")) {
      file = line.slice(6);
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      if (
        file.endsWith("scripts/scan-secrets.ts") ||
        file.endsWith("tests/security-guards.test.ts")
      ) {
        continue;
      }
      findings.push(
        ...scanTextForSecrets(line.slice(1), `git:${commit}:${file}`)
      );
    }
  }
  return findings;
}

function main() {
  const wt = scanWorkingTree(".");
  const hist = scanGitHistory();
  const all = [...wt, ...hist];
  if (all.length > 0) {
    console.error(`Secret scan failed with ${all.length} finding(s):`);
    for (const f of all) {
      console.error(` - ${f.location} [${f.pattern}] ${f.preview}`);
    }
    process.exit(1);
  }
  console.log("Secret scan passed: 0 findings in working tree and git history.");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.normalize("scripts/scan-secrets.ts"))
) {
  main();
}
