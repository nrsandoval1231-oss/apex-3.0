"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isOperationsPath } from "../lib/site-routes";
import { PublicNotFound } from "./marketing/public-not-found";
import { ArrowLeft } from "lucide-react";
import { EmptyState, PageHeader } from "./ui";
export default function NotFoundView() {
  const pathname = usePathname();
  if (!isOperationsPath(pathname)) return <PublicNotFound />;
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
