import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminApiError, adminRoute } from "@/lib/admin/api";
import { saveImportRowOverride } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

const RowOverrideBodySchema = z.object({
  fileHash: z.string().min(16).max(128),
  questionText: z.string().min(1).max(2000),
  optionA: z.string().min(1).max(500),
  optionB: z.string().min(1).max(500),
  optionC: z.string().min(1).max(500),
  optionD: z.string().min(1).max(500),
  correctOption: z.enum(["A", "B", "C", "D"]),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
});

export const PATCH = adminRoute(async ({ admin, request, params }) => {
  const rowNumber = Number.parseInt(params.rowNumber, 10);
  if (!Number.isFinite(rowNumber) || rowNumber < 1) {
    throw new AdminApiError("Invalid row number.", 400);
  }
  const body = await request.json().catch(() => null);
  const parsed = RowOverrideBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.issues[0]?.message || "Invalid row override payload.",
      400
    );
  }

  const { fileHash, ...override } = parsed.data;
  const result = await saveImportRowOverride(admin, {
    jobId: params.jobId,
    rowNumber,
    fileHash,
    override,
  });
  return NextResponse.json(result);
});
