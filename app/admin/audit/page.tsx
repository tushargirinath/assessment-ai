import { requireFullAdmin } from "@/lib/admin/auth";
import { prisma } from "@/lib/db";
import { AuditListQuerySchema } from "@/lib/admin/validations/audit";
import { listAuditEntries } from "@/lib/admin/services/audit";
import { AuditClient } from "./audit-client";

export const dynamic = "force-dynamic";

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireFullAdmin("/admin/audit");
  const sp = await searchParams;
  const pick = (k: string) => {
    const v = sp[k];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };

  const parsed = AuditListQuerySchema.safeParse({
    adminId: pick("adminId"),
    action: pick("action"),
    entityType: pick("entityType"),
    entityId: pick("entityId"),
    from: pick("from"),
    to: pick("to"),
  });

  const initialQuery = parsed.success ? parsed.data : {};
  const [adminOptions, initialData] = await Promise.all([
    prisma.admins.findMany({
      select: { user_id: true, email: true, name: true },
      orderBy: { email: "asc" },
    }),
    listAuditEntries(admin, initialQuery).catch(() => ({
      items: [],
      nextCursor: null,
      appliedRange: {
        from: new Date(Date.now() - 7 * 86400000).toISOString(),
        to: new Date().toISOString(),
      },
    })),
  ]);

  return (
    <AuditClient
      initialData={initialData}
      adminOptions={adminOptions.map((a) => ({
        userId: a.user_id,
        label: a.name ? `${a.name} (${a.email})` : a.email,
      }))}
      initialFilters={{
        adminId: initialQuery.adminId ?? "",
        action: initialQuery.action ?? "",
        entityType: initialQuery.entityType ?? "",
        entityId: initialQuery.entityId ?? "",
        from: initialData.appliedRange.from.slice(0, 10),
        to: initialData.appliedRange.to.slice(0, 10),
      }}
    />
  );
}
