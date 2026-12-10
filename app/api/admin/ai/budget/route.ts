import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin }) => {
  const budget = await getAdminAiBudgetStatus(admin.userId);
  return NextResponse.json({ budget });
});
