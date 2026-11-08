import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
if (process.env.NODE_ENV === "development") initOpenNextCloudflareForDev();
const config: NextConfig = {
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
