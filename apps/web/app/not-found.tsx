import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { EmptyState, PageHeader } from "../components/ui";
export default function NotFound() {
  return (
    <div className="state-page">
      <PageHeader
        title="Page not found"
        description="This destination is unavailable."
      />
      <EmptyState
        kind="search"
        title="No matching page"
        description="The address may be out of date, or the requested record does not exist."
        action={
          <Link href="/today" className="button button-secondary">
            <ArrowLeft size={15} /> Return to Today
          </Link>
        }
      />
    </div>
  );
}
