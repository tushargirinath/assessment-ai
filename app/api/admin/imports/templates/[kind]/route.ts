import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { can } from "@/lib/admin/permissions";
import {
  buildCsvTemplate,
  buildXlsxTemplate,
} from "@/lib/admin/imports/columns";
import { parseImportKindParam } from "@/lib/admin/imports/multipart";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, request, params }) => {
  if (!can(admin.role, "import")) {
    throw new AdminApiError("Forbidden", 403);
  }

  const kind = parseImportKindParam(params.kind.toUpperCase());
  const sp = new URL(request.url).searchParams;
  const format = sp.get("format")?.toLowerCase() === "xlsx" ? "xlsx" : "csv";
  const variant = sp.get("variant")?.toLowerCase() === "team" ? "team" : "standard";

  const slug = `${kind.toLowerCase()}${variant === "team" ? "-team" : ""}`;
  if (format === "xlsx") {
    const buf = await buildXlsxTemplate(kind, variant);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="template-${slug}.xlsx"`,
      },
    });
  }

  const csv = buildCsvTemplate(kind, variant);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="template-${slug}.csv"`,
    },
  });
});
