import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CatalogMoveSchema } from "@/lib/admin/validations/catalog";
import { moveArea } from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const area = await moveArea(admin, params.id, body);
    return NextResponse.json({ area });
  },
  { minRole: "ADMIN_FULL", schema: CatalogMoveSchema }
);
