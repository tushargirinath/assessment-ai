import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { QuestionStatusChangeSchema } from "@/lib/admin/validations/questions";
import { changeQuestionStatus } from "@/lib/admin/services/questions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const question = await changeQuestionStatus(admin, params.id, body);
    return NextResponse.json({ question });
  },
  { minRole: "ADMIN_FULL", schema: QuestionStatusChangeSchema }
);
