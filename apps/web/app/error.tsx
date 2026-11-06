"use client";
import { useEffect } from "react";
import { EmptyState, PageHeader } from "../components/ui";
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("APEX workspace rendering failed:", error);
  }, [error]);
  return (
    <div className="state-page">
      <PageHeader
        title="This view could not load"
        description="The page hit an unexpected error."
      />
      <EmptyState
        kind="error"
        title="Try again"
        description="Retry loading the current view."
        action={
          <button className="button button-secondary" onClick={reset}>
            Try again
          </button>
        }
      />
    </div>
  );
}
