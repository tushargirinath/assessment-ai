import { Clock } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { EmptyState } from "@/components/ui/empty-state";

export function ComingSoon({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: "Admin", href: "/admin" },
          { label: title },
        ]}
        title={title}
        description={description}
      />
      <EmptyState
        title="Coming soon"
        description="This management section will be enabled in the next phase. No changes to the live catalog are active here yet."
        icon={<Clock className="h-6 w-6" aria-hidden="true" />}
      />
    </div>
  );
}
