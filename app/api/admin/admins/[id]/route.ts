import { NextResponse } from "next/server";
import { adminRoute, AdminApiError, type AdminRouteContext } from "@/lib/admin/api";
import {
  UpdateAdminSchema,
  type UpdateAdminInput,
} from "@/lib/admin/validations/admins";
import { updateAdmin } from "@/lib/admin/services/admins";

export const PATCH = adminRoute(
  async ({ admin, body, params }: AdminRouteContext<UpdateAdminInput, { id: string }>) => {
    const id = params.id?.trim();
    if (!id) {
      throw new AdminApiError("Admin ID is required.", 400);
    }
    const updated = await updateAdmin(admin, id, body);
    return NextResponse.json(updated, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  { minRole: "ADMIN_FULL", schema: UpdateAdminSchema }
);
