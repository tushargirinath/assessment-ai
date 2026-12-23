import { describe, it, expect } from "vitest";
import {
  assertStagingSafe,
  DEFAULT_PRODUCTION_REF,
  extractSupabaseRefFromDatabaseUrl,
  extractSupabaseRefFromUrl,
} from "@/lib/staging/guard";

describe("Staging Safety Guard", () => {
  const STAGING_REF = "abcdefghijklmnop";

  it("extracts project refs from Supabase REST and Postgres URLs", () => {
    expect(extractSupabaseRefFromUrl(`https://${STAGING_REF}.supabase.co`)).toBe(STAGING_REF);
    expect(
      extractSupabaseRefFromDatabaseUrl(
        `postgresql://postgres.${STAGING_REF}:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true`
      )
    ).toBe(STAGING_REF);
    expect(
      extractSupabaseRefFromDatabaseUrl(
        `postgresql://postgres:dummy123@db.${STAGING_REF}.supabase.co:5432/postgres`
      )
    ).toBe(STAGING_REF);
  });

  it("passes when E2E_STAGING_PROJECT_REF, NEXT_PUBLIC_SUPABASE_URL, and DATABASE_URL all match a non-production ref", () => {
    const res = assertStagingSafe({
      E2E_STAGING_PROJECT_REF: STAGING_REF,
      NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
      DATABASE_URL: `postgresql://postgres.${STAGING_REF}:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
    } as unknown as NodeJS.ProcessEnv);
    expect(res.stagingRef).toBe(STAGING_REF);
  });

  it("refuses when E2E_STAGING_PROJECT_REF is missing", () => {
    expect(() =>
      assertStagingSafe({
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
        DATABASE_URL: `postgresql://postgres.${STAGING_REF}:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(/E2E_STAGING_PROJECT_REF is missing/);
  });

  it("refuses when any ref matches PRODUCTION_SUPABASE_REF", () => {
    expect(() =>
      assertStagingSafe({
        E2E_STAGING_PROJECT_REF: DEFAULT_PRODUCTION_REF,
        NEXT_PUBLIC_SUPABASE_URL: `https://${DEFAULT_PRODUCTION_REF}.supabase.co`,
        DATABASE_URL: `postgresql://postgres.${DEFAULT_PRODUCTION_REF}:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(/production Supabase project/);
  });

  it("refuses when staging NEXT_PUBLIC_SUPABASE_URL is mixed with production DATABASE_URL", () => {
    expect(() =>
      assertStagingSafe({
        E2E_STAGING_PROJECT_REF: STAGING_REF,
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
        DATABASE_URL: `postgresql://postgres.${DEFAULT_PRODUCTION_REF}:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(/production Supabase project/);
  });

  it("refuses when NEXT_PUBLIC_SUPABASE_URL and DATABASE_URL point to two different non-prod refs", () => {
    expect(() =>
      assertStagingSafe({
        E2E_STAGING_PROJECT_REF: STAGING_REF,
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
        DATABASE_URL: `postgresql://postgres.otherref123456:dummy123@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(/Mismatched project refs/);
  });
});
