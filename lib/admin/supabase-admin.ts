import "server-only";
import { createClient } from "@supabase/supabase-js";

function createSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Supabase service role configuration is missing");
  }
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function verifySupabaseUserEmailConfirmed(
  userId: string,
  expectedEmail: string
): Promise<{ confirmed: boolean; reason?: string }> {
  const client = createSupabaseAdminClient();
  const { data, error } = await client.auth.admin.getUserById(userId);
  if (error || !data?.user) {
    return {
      confirmed: false,
      reason: "Could not verify the user's authentication account.",
    };
  }

  const authEmail = data.user.email?.trim().toLowerCase() ?? "";
  if (authEmail !== expectedEmail.trim().toLowerCase()) {
    return {
      confirmed: false,
      reason: "Auth account email does not match the profile email.",
    };
  }

  if (!data.user.email_confirmed_at) {
    return {
      confirmed: false,
      reason:
        "This user has not confirmed their email address yet. Ask them to confirm their email before adding them as an admin.",
    };
  }

  return { confirmed: true };
}
