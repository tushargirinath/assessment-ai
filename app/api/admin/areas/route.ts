import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CreateAreaSchema } from "@/lib/admin/validations/catalog";
import { createArea } from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body }) => {
    const area = await createArea(admin, body);
    return NextResponse.json({ area }, { status: 201 });
  },
  { schema: CreateAreaSchema }
);
