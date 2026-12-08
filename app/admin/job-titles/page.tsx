import { requireAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminJobTitlesPage() {
  await requireAdmin("/admin/job-titles");
  return (
    <ComingSoon
      title="Job titles"
      description="Manage role definitions, assessment flows, and library job descriptions."
    />
  );
}
