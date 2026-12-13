import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { BulkQuestionStatusSchema } from "@/lib/admin/validations/questions";
import { bulkChangeQuestionStatus } from "@/lib/admin/services/questions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body }) => {
    const result = await bulkChangeQuestionStatus(admin, body);
    return NextResponse.json(result);
  },
  { minRole: "ADMIN_FULL", schema: BulkQuestionStatusSchema }
);
