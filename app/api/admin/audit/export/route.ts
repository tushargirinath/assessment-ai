import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { AuditListQuerySchema } from "@/lib/admin/validations/audit";
import { exportAuditCsv } from "@/lib/admin/services/audit";

export const GET = adminRoute(
  async ({ request, admin }) => {
    const sp = request.nextUrl.searchParams;
    const parsed = AuditListQuerySchema.safeParse({
      adminId: sp.get("adminId") || undefined,
      action: sp.get("action") || undefined,
      entityType: sp.get("entityType") || undefined,
      entityId: sp.get("entityId") || undefined,
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
    });
    if (!parsed.success) {
      throw new AdminApiError("Invalid audit export parameters.", 400);
    }

    const { csv } = await exportAuditCsv(admin, parsed.data);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="audit-log.csv"',
        "Cache-Control": "no-store",
      },
    });
  },
  { minRole: "ADMIN_FULL" }
);
