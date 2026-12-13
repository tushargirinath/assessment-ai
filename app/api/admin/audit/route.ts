import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { AuditListQuerySchema } from "@/lib/admin/validations/audit";
import { listAuditEntries } from "@/lib/admin/services/audit";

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
      cursorCreatedAt: sp.get("cursorCreatedAt") || undefined,
      cursorId: sp.get("cursorId") || undefined,
    });
    if (!parsed.success) {
      throw new AdminApiError("Invalid audit query parameters.", 400);
    }

    const result = await listAuditEntries(admin, parsed.data);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  { minRole: "ADMIN_FULL" }
);
