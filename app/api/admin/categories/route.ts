import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CreateCategorySchema } from "@/lib/admin/validations/catalog";
import {
  createCategory,
  listCategoriesWithAreas,
} from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const categories = await listCategoriesWithAreas(admin, {
    search: sp.get("search") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    status: sp.get("status") ?? undefined,
    showArchived: sp.get("showArchived") === "true",
    myDrafts: sp.get("myDrafts") === "true",
  });
  return NextResponse.json({ categories });
});

export const POST = adminRoute(
  async ({ admin, body }) => {
    const category = await createCategory(admin, body);
    return NextResponse.json({ category }, { status: 201 });
  },
  { schema: CreateCategorySchema }
);
