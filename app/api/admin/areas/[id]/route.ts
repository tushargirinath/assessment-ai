import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { UpdateAreaSchema } from "@/lib/admin/validations/catalog";
import {
  deleteArea,
  getAreaDetail,
  updateArea,
} from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const detail = await getAreaDetail(admin, params.id);
  return NextResponse.json(detail);
});

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const area = await updateArea(admin, params.id, body);
    return NextResponse.json({ area });
  },
  { schema: UpdateAreaSchema }
);

export const DELETE = adminRoute(
  async ({ admin, params }) => {
    const result = await deleteArea(admin, params.id);
    return NextResponse.json(result);
  },
  { minRole: "ADMIN_FULL" }
);
