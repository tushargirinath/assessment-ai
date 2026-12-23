import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminApiError, adminRoute } from "@/lib/admin/api";
import { MAX_MULTIPART_BODY_BYTES } from "@/lib/admin/imports/columns";
import { extractImportUpload } from "@/lib/admin/imports/multipart";
import { quickImport } from "@/lib/admin/services/quickImport";

export const dynamic = "force-dynamic";

const QuickOptionsSchema = z.object({
  saveAsMode: z.enum(["FOLLOW_FILE", "ALWAYS_DRAFT", "ALWAYS_LIVE"]).default("FOLLOW_FILE"),
  defaultJobTitleId: z.string().min(1).max(120).optional(),
  defaultCategoryId: z.string().min(1).max(120).optional(),
  skipDuplicates: z.boolean().default(true),
  shuffleMode: z.enum(["AUTO", "ON", "OFF"]).default("AUTO"),
  linkSkillsToJobTitles: z.boolean().optional(),
  forcePublishNewJobTitles: z.boolean().optional(),
  importAgain: z.boolean().optional(),
});

export const POST = adminRoute(
  async ({ admin, request }) => {
    const { fileName, mimeType, buffer, formData } = await extractImportUpload(request);
    const rawOpts = formData.get("options");
    let parsedJson: unknown = {};
    if (typeof rawOpts === "string" && rawOpts.trim()) {
      try {
        parsedJson = JSON.parse(rawOpts);
      } catch {
        throw new AdminApiError("Invalid import options.", 400);
      }
    }
    const parsed = QuickOptionsSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new AdminApiError(
        parsed.error.issues[0]?.message || "Invalid import options.",
        400
      );
    }

    const result = await quickImport(admin, {
      fileName,
      mimeType,
      buffer,
      options: parsed.data,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  },
  {
    contentType: "multipart",
    maxBodyBytes: MAX_MULTIPART_BODY_BYTES,
  }
);
