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
import { SiteBoundary } from "../components/site-boundary";
export const metadata: Metadata = {
  icons: { icon: "/brand/apex-lion.png" },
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
        <SiteBoundary>{children}</SiteBoundary>
      </body>
    </html>
  );
}
