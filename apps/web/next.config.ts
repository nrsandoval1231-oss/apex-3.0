import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { securityHeaderRules } from "./lib/security-headers";
if (process.env.NODE_ENV === "development") initOpenNextCloudflareForDev();
const config: NextConfig = {
  // ESLint runs as its own stage (`pnpm run lint`) with the root flat config.
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    return securityHeaderRules({
      development: process.env.NODE_ENV === "development",
    });
  },
  async redirects() {
    return [
      {
        source: "/design-and-renovation",
        destination: "/design-renovation",
        permanent: true,
      },
    ];
  },
};
export default config;
