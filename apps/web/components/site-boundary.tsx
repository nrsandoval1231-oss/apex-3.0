"use client";
import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { isOperationsPath } from "../lib/site-routes";
const OperationsLayout = dynamic(() => import("./operations-layout"));
export function SiteBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isOperationsPath(pathname) ? (
    <OperationsLayout>{children}</OperationsLayout>
  ) : (
    children
  );
}
