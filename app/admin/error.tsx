"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function AdminErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="py-12">
      <ErrorState
        title="Unable to load admin view"
        description="Something went wrong while loading this section. Please try again."
        onRetry={() => reset()}
      />
    </div>
  );
}
