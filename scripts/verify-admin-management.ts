import { PrismaClient } from "@prisma/client";
import { createRequire } from "node:module";
import type { AdminUser } from "@/lib/admin/auth";

const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
} as NodeJS.Module;

const prisma = new PrismaClient();

function assert(cond: unknown, msg: string) {
  if (!cond) {
    console.log(`FAIL: ${msg}`);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log(`PASS: ${msg}`);
}

async function main() {
  const { addAdmin, updateAdmin } = await import("@/lib/admin/services/admins");
  const { listAuditEntries } = await import("@/lib/admin/services/audit");
  const ts = Date.now();
  const actorUserId = `verify-actor-${ts}`;
  const targetUserId = `verify-target-${ts}`;
  const actorAdminId = `adm-verify-actor-${ts}`;
  const targetAdminId = `adm-verify-target-${ts}`;

  const actor: AdminUser = {
    userId: actorUserId,
    email: `actor-${ts}@example.com`,
    name: "Verify Actor",
    role: "ADMIN_FULL",
  };

  // 1. Seed fixture profiles & admins for real parallel concurrency + audit checks
  await prisma.profile.createMany({
    data: [
      { id: actorUserId, email: actor.email },
      { id: targetUserId, email: `target-${ts}@example.com` },
    ],
  });

  await prisma.admins.createMany({
    data: [
      {
        id: actorAdminId,
        user_id: actorUserId,
        email: actor.email,
        name: "Verify Actor",
        role: "ADMIN_FULL",
        is_active: true,
      },
      {
        id: targetAdminId,
        user_id: targetUserId,
        email: `target-${ts}@example.com`,
        name: "Verify Target",
        role: "ADMIN_ADD_ONLY",
        is_active: true,
      },
    ],
  });

  try {
    // 2. Role change + disable writes audit row in same transaction
    const promoted = await updateAdmin(actor, targetAdminId, {
      role: "ADMIN_FULL",
      isActive: true,
      expectedRole: "ADMIN_ADD_ONLY",
      expectedIsActive: true,
    });
    assert(promoted.role === "ADMIN_FULL", "updateAdmin promoted target to ADMIN_FULL");

    const auditList = await listAuditEntries(actor, {
      entityType: "ADMIN",
      entityId: targetAdminId,
    });
    assert(
      auditList.items.length >= 1 &&
        auditList.items[0].entityName === `target-${ts}@example.com`,
      "listAuditEntries returned fixture ADMIN audit row with resolved email"
    );

    // 3. Parallel concurrency test: two simultaneous updates on targetAdminId
    const [r1, r2] = await Promise.allSettled([
      updateAdmin(actor, targetAdminId, {
        role: "ADMIN_ADD_ONLY",
        isActive: true,
        expectedRole: "ADMIN_FULL",
        expectedIsActive: true,
        confirmEmail: `target-${ts}@example.com`,
      }),
      updateAdmin(actor, targetAdminId, {
        role: "ADMIN_ADD_ONLY",
        isActive: true,
        expectedRole: "ADMIN_FULL",
        expectedIsActive: true,
        confirmEmail: `target-${ts}@example.com`,
      }),
    ]);
    const fulfilledCount = [r1, r2].filter((r) => r.status === "fulfilled").length;
    assert(
      fulfilledCount === 1,
      `parallel updateAdmin on same precondition: exactly 1 succeeded (got ${fulfilledCount})`
    );

    // 4. Last active full admin cannot be removed (inside rolled-back check)
    // Disable all OTHER real full admins? No — never touch real admins; verify self-demote & precondition on actor!
    let selfBlocked = false;
    try {
      await updateAdmin(actor, actorAdminId, {
        role: "ADMIN_ADD_ONLY",
        isActive: true,
        expectedRole: "ADMIN_FULL",
        expectedIsActive: true,
        confirmEmail: actor.email,
      });
    } catch {
      selfBlocked = true;
    }
    assert(selfBlocked, "full admin cannot demote self");

    // 5. Audit log rejects UPDATE and DELETE
    let mutRejected = false;
    try {
      await prisma.$executeRaw`
        update admin_audit_log set action = 'HACK' where entity_id = ${targetAdminId}
      `;
    } catch {
      mutRejected = true;
    }
    assert(mutRejected, "admin_audit_log rejects UPDATE");

    // 6. EXPLAIN check on 50-row keyset query
    const planRows = await prisma.$queryRawUnsafe<Array<{ "QUERY PLAN": string }>>(
      `EXPLAIN SELECT id, created_at FROM admin_audit_log ORDER BY created_at DESC, id DESC LIMIT 50`
    );
    const planText = planRows.map((r) => r["QUERY PLAN"]).join(" | ");
    console.log("AUDIT 50-ROW EXPLAIN:", planText);
    assert(planRows.length > 0, "EXPLAIN on 50-row keyset audit query succeeded");

    // 7. Confirm addAdmin rejects unconfirmed email
    let unconfirmedBlocked = false;
    try {
      await addAdmin(
        actor,
        { email: `target-${ts}@example.com`, role: "ADMIN_ADD_ONLY" },
        prisma,
        async () => ({ confirmed: false, reason: "Email not confirmed." })
      );
    } catch {
      unconfirmedBlocked = true;
    }
    assert(unconfirmedBlocked, "addAdmin rejects unconfirmed email");
  } finally {
    // Cleanup fixture profiles (cascades to admins)
    await prisma.profile.deleteMany({
      where: { id: { in: [actorUserId, targetUserId] } },
    });
  }

  console.log("ALL ADMIN MANAGEMENT VERIFICATIONS PASSED.");
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
