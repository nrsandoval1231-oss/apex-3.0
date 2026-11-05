import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { EmptyState, PageHeader } from "../components/ui";
export default function NotFound() {
  return (
    <div className="state-page">
      <PageHeader
        title="Page not found"
        description="This destination isn’t available in the demonstration."
      />
      <EmptyState
        kind="search"
        title="No matching page"
        description="The address may be out of date, or the requested demonstration record does not exist."
        action={
          <Link href="/" className="button button-secondary">
            <ArrowLeft size={15} /> Return to Today
          </Link>
        }
      />
    </div>
  );
}
