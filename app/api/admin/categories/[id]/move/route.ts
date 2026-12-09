import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CatalogMoveSchema } from "@/lib/admin/validations/catalog";
import { moveCategory } from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const category = await moveCategory(admin, params.id, body);
    return NextResponse.json({ category });
  },
  { minRole: "ADMIN_FULL", schema: CatalogMoveSchema }
);
