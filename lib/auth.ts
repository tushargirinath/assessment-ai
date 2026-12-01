import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";

export interface CurrentUser {
  id: string;
  email: string;
}

// In-memory cache of verified user profile IDs to avoid redundant DB round-trips
const verifiedProfileIds = new Set<string>();

/**
 * Server-side helper to retrieve the authenticated user.
 * Wrapped in React cache() to deduplicate lookups across the same request.
 * Profile sync is performed only when the profile record is missing from the database.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !user.email) {
    return null;
  }

  // Ensure user profile exists in database without running an upsert on every request
  if (!verifiedProfileIds.has(user.id)) {
    try {
      const existing = await prisma.profile.findUnique({
        where: { id: user.id },
        select: { id: true },
      });

      if (!existing) {
        await prisma.profile.create({
          data: { id: user.id, email: user.email },
        });
      }
      verifiedProfileIds.add(user.id);
    } catch (err) {
      console.error("Failed to sync user profile with database:", err);
    }
  }

  return {
    id: user.id,
    email: user.email,
  };
});
