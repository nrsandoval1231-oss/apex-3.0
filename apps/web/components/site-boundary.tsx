"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isOperationsPath } from "../lib/site-routes";
import OperationsLayout from "./operations-layout";
export function SiteBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return isOperationsPath(pathname) ? (
    <OperationsLayout>{children}</OperationsLayout>
  ) : (
    children
  );
}
