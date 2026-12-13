import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { MAX_MULTIPART_BODY_BYTES } from "@/lib/admin/imports/columns";
import {
  extractImportUpload,
  parseImportOptionsField,
} from "@/lib/admin/imports/multipart";
import { commitImport } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, request, params }) => {
    const { fileName, mimeType, buffer, formData } =
      await extractImportUpload(request);
    const options = parseImportOptionsField(formData.get("options"));
    const importAgain = formData.get("importAgain") === "true";

    const result = await commitImport(admin, {
      jobId: params.jobId,
      fileName,
      mimeType,
      buffer,
      options,
      importAgain,
    });
    return NextResponse.json(result, { status: 201 });
  },
  {
    contentType: "multipart",
    maxBodyBytes: MAX_MULTIPART_BODY_BYTES,
  }
);
