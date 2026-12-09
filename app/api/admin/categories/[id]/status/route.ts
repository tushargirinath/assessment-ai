import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CatalogStatusChangeSchema } from "@/lib/admin/validations/catalog";
import { changeCategoryStatus } from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const category = await changeCategoryStatus(admin, params.id, body);
    return NextResponse.json({ category });
  },
  { minRole: "ADMIN_FULL", schema: CatalogStatusChangeSchema }
);
