import { NextResponse } from "next/server";
import { adminRoute, AdminApiError, type AdminRouteContext } from "@/lib/admin/api";
import {
  PublishRolePackageSchema,
  type PublishRolePackageInput,
} from "@/lib/admin/validations/coverage";
import { publishRolePackage } from "@/lib/admin/services/coverage";

export const POST = adminRoute(
  async ({
    admin,
    body,
    params,
  }: AdminRouteContext<PublishRolePackageInput, { id: string }>) => {
    const id = params.id?.trim();
    if (!id) throw new AdminApiError("Role ID is required.", 400);
    const result = await publishRolePackage(admin, id, body);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  { minRole: "ADMIN_FULL", schema: PublishRolePackageSchema }
);
