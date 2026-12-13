import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import {
  AddAdminSchema,
  AdminListQuerySchema,
} from "@/lib/admin/validations/admins";
import { addAdmin, listAdmins } from "@/lib/admin/services/admins";

export const GET = adminRoute(
  async ({ request, admin }) => {
    const sp = request.nextUrl.searchParams;
    const parsed = AdminListQuerySchema.safeParse({
      role: sp.get("role") || undefined,
      status: sp.get("status") || undefined,
    });
    if (!parsed.success) {
      throw new AdminApiError("Invalid filter parameters.", 400);
    }

    const result = await listAdmins(admin, parsed.data);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  { minRole: "ADMIN_FULL" }
);

export const POST = adminRoute(
  async ({ admin, body }) => {
    const created = await addAdmin(admin, body);
    return NextResponse.json(created, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  },
  { minRole: "ADMIN_FULL", schema: AddAdminSchema }
);
