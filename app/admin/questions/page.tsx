import { requireAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminQuestionsPage() {
  await requireAdmin("/admin/questions");
  return (
    <ComingSoon
      title="Question library"
      description="Review, draft, publish, and archive MCQ and coding questions."
    />
  );
}
