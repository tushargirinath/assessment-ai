import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminApiError, adminRoute } from "@/lib/admin/api";
import {
  previewImportPublish,
  publishImport,
} from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

const PublishBodySchema = z.object({
  confirmForce: z.boolean().optional(),
});

export const GET = adminRoute(
  async ({ admin, params }) => {
    const preview = await previewImportPublish(admin, params.jobId);
    return NextResponse.json(preview);
  },
  { minRole: "ADMIN_FULL" }
);

export const POST = adminRoute(
  async ({ admin, request, params }) => {
    const body = await request.json().catch(() => ({}));
    const parsed = PublishBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new AdminApiError("Invalid publish request.", 400);
    }
    const result = await publishImport(admin, {
      jobId: params.jobId,
      confirmForce: parsed.data.confirmForce,
    });
    return NextResponse.json(result);
  },
  { minRole: "ADMIN_FULL" }
);
