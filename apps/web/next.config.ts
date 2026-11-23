import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { securityHeaderRules } from "./lib/security-headers";
if (process.env.NODE_ENV === "development") initOpenNextCloudflareForDev();
const config: NextConfig = {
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
