import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getPermissionsSummary } from "@/lib/admin/permissions";

export const GET = adminRoute(async ({ admin }) => {
  return NextResponse.json({
    role: admin.role,
    permissions: getPermissionsSummary(admin.role),
  });
});
