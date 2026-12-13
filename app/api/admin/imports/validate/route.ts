import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { MAX_MULTIPART_BODY_BYTES } from "@/lib/admin/imports/columns";
import {
  extractImportUpload,
  parseImportKindParam,
  parseImportOptionsField,
} from "@/lib/admin/imports/multipart";
import { validateImport } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, request }) => {
    const { fileName, mimeType, buffer, formData } =
      await extractImportUpload(request);
    const kind = parseImportKindParam(
      String(formData.get("kind") ?? "").toUpperCase()
    );
    const options = parseImportOptionsField(formData.get("options"));
    const revalidationJobId =
      typeof formData.get("revalidationJobId") === "string"
        ? (formData.get("revalidationJobId") as string).trim() || undefined
        : undefined;

    const result = await validateImport(admin, {
      kind,
      fileName,
      mimeType,
      buffer,
      options,
      revalidationJobId,
    });
    return NextResponse.json(result);
  },
  {
    contentType: "multipart",
    maxBodyBytes: MAX_MULTIPART_BODY_BYTES,
  }
);
