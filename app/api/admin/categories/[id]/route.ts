import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { UpdateCategorySchema } from "@/lib/admin/validations/catalog";
import {
  deleteCategory,
  getCategoryDetail,
  updateCategory,
} from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const detail = await getCategoryDetail(admin, params.id);
  return NextResponse.json(detail);
});

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const category = await updateCategory(admin, params.id, body);
    return NextResponse.json({ category });
  },
  { schema: UpdateCategorySchema }
);

export const DELETE = adminRoute(
  async ({ admin, params }) => {
    const result = await deleteCategory(admin, params.id);
    return NextResponse.json(result);
  },
  { minRole: "ADMIN_FULL" }
);
