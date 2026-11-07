import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/500.css";
import "@fontsource/montserrat/600.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/open-sans/400.css";
import "@fontsource/open-sans/500.css";
import "@fontsource/open-sans/600.css";
import "@fontsource/open-sans/700.css";
import "./globals.css";
import { OperationsProvider } from "../components/operations-provider";
import { AppShell } from "../components/shell";
export const metadata: Metadata = {
  title: {
    default: "APEX 3.0 · Apex Designer Pools",
    template: "%s · APEX 3.0",
  },
  description: "Apex Designer Pools project operations workspace.",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <OperationsProvider>
          <AppShell>{children}</AppShell>
        </OperationsProvider>
      </body>
    </html>
  );
}
