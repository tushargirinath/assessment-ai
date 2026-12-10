import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { GenerateAdminJdSchema } from "@/lib/admin/validations/jobDescriptions";
import { generateAdminJdDraft } from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body }) => {
    const draft = await generateAdminJdDraft(admin, body);
    return NextResponse.json(draft);
  },
  { schema: GenerateAdminJdSchema }
);
