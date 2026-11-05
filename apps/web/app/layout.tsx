import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "./globals.css";
import { AppShell } from "../components/shell";
export const metadata: Metadata = {
  title: {
    default: "APEX 3.0 · Apex Designer Pools",
    template: "%s · APEX 3.0",
  },
  description:
    "Apex Designer Pools operational workspace. This environment contains fictional demonstration data.",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
