import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { GenerateMcqDraftsSchema } from "@/lib/admin/validations/questions";
import { generateMcqDrafts } from "@/lib/admin/services/questionAi";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body }) => {
    const result = await generateMcqDrafts(admin, body);
    return NextResponse.json(result);
  },
  { schema: GenerateMcqDraftsSchema }
);
