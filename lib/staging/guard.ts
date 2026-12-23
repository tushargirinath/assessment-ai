import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

export const DEFAULT_PRODUCTION_REF = "rgczqnhwcgfygacmjtrh";

export function extractSupabaseRefFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = url.trim().match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co(?:\/|$)/i);
  return m ? m[1].toLowerCase() : null;
}

export function extractSupabaseRefFromDatabaseUrl(
  dbUrl: string | undefined
): string | null {
  if (!dbUrl) return null;
  const trimmed = dbUrl.trim();
  // Pooler format: postgresql://postgres.<ref>:<dummy-pass>@aws-0-...pooler.supabase.com:6543/postgres
  const poolerMatch = trimmed.match(/\/\/[^:/@]+\.([a-z0-9-]+):[^@]+@/i);
  if (poolerMatch) return poolerMatch[1].toLowerCase();
  // Direct format: postgresql://postgres:<dummy-pass>@db.<ref>.supabase.co:5432/postgres
  const directMatch = trimmed.match(/@db\.([a-z0-9-]+)\.supabase\.co/i);
  if (directMatch) return directMatch[1].toLowerCase();
  return null;
}

export function getProductionRef(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.PRODUCTION_SUPABASE_REF?.trim().toLowerCase();
  if (fromEnv) return fromEnv;
  const refFile = path.resolve(".production-supabase-ref");
  if (fs.existsSync(refFile)) {
    const fromFile = fs.readFileSync(refFile, "utf8").trim().toLowerCase();
    if (fromFile) return fromFile;
  }
  return DEFAULT_PRODUCTION_REF;
}

export function assertStagingSafe(env: NodeJS.ProcessEnv = process.env): {
  stagingRef: string;
} {
  const prodRef = getProductionRef(env);
  const stagingRef = env.E2E_STAGING_PROJECT_REF?.trim().toLowerCase();
  if (!stagingRef) {
    throw new Error(
      "STAGING GUARD BLOCKED: E2E_STAGING_PROJECT_REF is missing. Refusing to run."
    );
  }

  const urlRef = extractSupabaseRefFromUrl(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!urlRef) {
    throw new Error(
      "STAGING GUARD BLOCKED: NEXT_PUBLIC_SUPABASE_URL is missing or not a valid Supabase URL."
    );
  }

  const dbRef = extractSupabaseRefFromDatabaseUrl(env.DATABASE_URL);
  if (!dbRef) {
    throw new Error(
      "STAGING GUARD BLOCKED: DATABASE_URL is missing or its Supabase project ref could not be derived."
    );
  }

  if (stagingRef === prodRef || urlRef === prodRef || dbRef === prodRef) {
    throw new Error(
      `STAGING GUARD BLOCKED: Refuses to run against production Supabase project (${prodRef}).`
    );
  }

  if (urlRef !== stagingRef || dbRef !== stagingRef) {
    throw new Error(
      `STAGING GUARD BLOCKED: Mismatched project refs (E2E_STAGING_PROJECT_REF=${stagingRef}, NEXT_PUBLIC_SUPABASE_URL=${urlRef}, DATABASE_URL=${dbRef}).`
    );
  }

  return { stagingRef };
}

export function loadStagingEnv(envPath = ".env.staging.local"): {
  stagingRef: string;
} {
  const resolved = path.resolve(envPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `STAGING GUARD BLOCKED: ${envPath} not found. See docs/STAGING_SETUP.md.`
    );
  }
  dotenv.config({ path: resolved, override: true });
  return assertStagingSafe(process.env);
}
