import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

let prodMfaWarningLogged = false;

/**
 * Opt-in MFA enforcement switch.
 * Defaults to false ("0") in every environment; only literal "1" enables it.
 */
export function isAdminMfaRequired(): boolean {
  const required = process.env.ADMIN_REQUIRE_MFA === "1";
  if (
    !required &&
    process.env.NODE_ENV === "production" &&
    !prodMfaWarningLogged
  ) {
    prodMfaWarningLogged = true;
    console.warn(
      "[admin-security] ADMIN_REQUIRE_MFA is not set to '1' in production; two-step sign-in is not enforced."
    );
  }
  return required;
}

/**
 * Validates redirectTo so it can only point to a safe same-origin /admin path
 * (excluding /admin/security/* to prevent redirect loops).
 */
export function sanitizeAdminRedirectTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/admin";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/admin")) return "/admin";
  if (trimmed.startsWith("//") || trimmed.includes("\\") || trimmed.includes(":")) {
    return "/admin";
  }
  if (
    trimmed === "/admin/security/setup" ||
    trimmed.startsWith("/admin/security/setup?") ||
    trimmed === "/admin/security/verify" ||
    trimmed.startsWith("/admin/security/verify?")
  ) {
    return "/admin";
  }
  return trimmed;
}

export interface AdminMfaState {
  aal: "aal1" | "aal2" | null;
  hasVerifiedFactor: boolean;
}

/**
 * Reads server-verified MFA assurance level from Supabase Auth on the current request.
 * Uses getUser() (verified with Auth server) + mfa.getAuthenticatorAssuranceLevel() / getClaims().
 */
export const getVerifiedAdminMfaState = cache(async (): Promise<AdminMfaState> => {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return { aal: null, hasVerifiedFactor: false };
  }

  let claimsAal: "aal1" | "aal2" | null = null;
  const authWithClaims = supabase.auth as unknown as {
    getClaims?: () => Promise<{ data?: { claims?: { aal?: string } } | null }>;
  };
  if (typeof authWithClaims.getClaims === "function") {
    try {
      const claimsRes = await authWithClaims.getClaims();
      const rawAal = claimsRes?.data?.claims?.aal;
      if (rawAal === "aal1" || rawAal === "aal2") {
        claimsAal = rawAal;
      }
    } catch {
      // Fallback to getAuthenticatorAssuranceLevel below
    }
  }

  const { data: aalData, error: aalError } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || !aalData) {
    return {
      aal: claimsAal ?? "aal1",
      hasVerifiedFactor: false,
    };
  }

  const currentLevel =
    aalData.currentLevel === "aal2" && (claimsAal === null || claimsAal === "aal2")
      ? "aal2"
      : "aal1";

  return {
    aal: currentLevel,
    hasVerifiedFactor: aalData.nextLevel === "aal2",
  };
});
