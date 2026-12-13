import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { SaveGeneratedMcqsSchema } from "@/lib/admin/validations/questions";
import { saveGeneratedDrafts } from "@/lib/admin/services/questionAi";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body }) => {
    const result = await saveGeneratedDrafts(admin, body);
    return NextResponse.json(result, { status: 201 });
  },
  { schema: SaveGeneratedMcqsSchema }
);
