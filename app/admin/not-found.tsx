import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";

export default function AdminNotFound() {
  return (
    <div className="mx-auto max-w-xl py-16 px-4">
      <EmptyState
        title="Page not found"
        description="The page you requested could not be found or you do not have access to view it."
      />
      <div className="mt-6 text-center">
        <Link
          href="/assessments"
          className="text-sm font-medium text-brand-600 hover:text-brand-700"
        >
          Back to assessments
        </Link>
      </div>
    </div>
  );
}
