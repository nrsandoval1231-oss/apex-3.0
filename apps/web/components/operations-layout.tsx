"use client";
import type { ReactNode } from "react";
import { OperationsProvider } from "./operations-provider";
import { AppShell } from "./shell";
export default function OperationsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <OperationsProvider>
      <AppShell>{children}</AppShell>
    </OperationsProvider>
  );
}
