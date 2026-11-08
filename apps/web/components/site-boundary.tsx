"use client";
import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
const OperationsLayout = dynamic(() => import("./operations-layout"));
const publicRoutes = new Set([
  "/",
  "/designer-pools",
  "/concrete-coating",
  "/design-renovation",
  "/inspiration",
  "/company",
  "/contact",
  "/image-credits",
]);
export function SiteBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return publicRoutes.has(pathname) ? (
    children
  ) : (
    <OperationsLayout>{children}</OperationsLayout>
  );
}
