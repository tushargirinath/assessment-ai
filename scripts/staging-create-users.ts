import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "@prisma/client";
import { loadStagingEnv } from "@/lib/staging/guard";

function upsertEnvKeys(filePath: string, updates: Record<string, string>) {
  let content = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  for (const [k, v] of Object.entries(updates)) {
    const line = `${k}="${v}"`;
    const re = new RegExp(`^${k}=.*$`, "m");
    if (re.test(content)) {
      content = content.replace(re, line);
    } else {
      content = content.trimEnd() + (content.length ? "\n" : "") + line + "\n";
    }
  }
  fs.writeFileSync(filePath, content, "utf8");
}

async function main() {
  const { stagingRef } = loadStagingEnv();
  console.log(`[staging-create-users] Guard passed for staging ref: ${stagingRef}`);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required in .env.staging.local");
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const prisma = new PrismaClient();

  const accounts = [
    {
      label: "CANDIDATE",
      emailKey: "E2E_CANDIDATE_EMAIL",
      passKey: "E2E_CANDIDATE_PASSWORD",
      email: process.env.E2E_CANDIDATE_EMAIL || "e2e-candidate@staging.local",
      name: "E2E Candidate",
      adminRole: null as "ADMIN_FULL" | "ADMIN_ADD_ONLY" | null,
    },
    {
      label: "ADMIN_FULL",
      emailKey: "E2E_ADMIN_FULL_EMAIL",
      passKey: "E2E_ADMIN_FULL_PASSWORD",
      email: process.env.E2E_ADMIN_FULL_EMAIL || "e2e-admin-full@staging.local",
      name: "E2E Full Admin",
      adminRole: "ADMIN_FULL" as const,
    },
    {
      label: "ADMIN_ADD_ONLY",
      emailKey: "E2E_ADMIN_ADD_EMAIL",
      passKey: "E2E_ADMIN_ADD_PASSWORD",
      email: process.env.E2E_ADMIN_ADD_EMAIL || "e2e-admin-add@staging.local",
      name: "E2E Add-Only Admin",
      adminRole: "ADMIN_ADD_ONLY" as const,
    },
  ];

  const { data: listData, error: listErr } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });
  if (listErr) throw listErr;

  const envUpdates: Record<string, string> = {};

  for (const acc of accounts) {
    const password = crypto.randomBytes(18).toString("base64url");
    const existing = listData.users.find(
      (u) => u.email?.toLowerCase() === acc.email.toLowerCase()
    );

    let userId: string;
    if (existing) {
      const { data: upd, error: updErr } = await supabase.auth.admin.updateUserById(
        existing.id,
        { password, email_confirm: true }
      );
      if (updErr) throw updErr;
      userId = upd.user.id;
      console.log(`Reused & rotated password for ${acc.label} (${acc.email})`);
    } else {
      const { data: crt, error: crtErr } = await supabase.auth.admin.createUser({
        email: acc.email,
        password,
        email_confirm: true,
      });
      if (crtErr) throw crtErr;
      userId = crt.user.id;
      console.log(`Created ${acc.label} (${acc.email})`);
    }

    await prisma.profile.upsert({
      where: { id: userId },
      update: { email: acc.email },
      create: { id: userId, email: acc.email },
    });

    if (acc.adminRole) {
      await prisma.admins.upsert({
        where: { user_id: userId },
        update: { email: acc.email, name: acc.name, role: acc.adminRole, is_active: true },
        create: {
          id: `adm-${acc.adminRole.toLowerCase()}-e2e`,
          user_id: userId,
          email: acc.email,
          name: acc.name,
          role: acc.adminRole,
          is_active: true,
        },
      });
    }

    envUpdates[acc.emailKey] = acc.email;
    envUpdates[acc.passKey] = password;
  }

  upsertEnvKeys(path.resolve(".env.staging.local"), envUpdates);
  console.log("Wrote random test credentials to .env.staging.local (not printed).");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("staging-create-users failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
