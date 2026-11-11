import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MarketingHeader } from "../../components/marketing/header";
import { MarketingFooter } from "../../components/marketing/sections";
import { InquiryAttributionTracker } from "../../components/marketing/inquiry-form";
import "../../components/marketing/marketing.css";
export const metadata: Metadata = {
  icons: { icon: "/brand/apex-lion.png" },
  title: {
    default: "APEX | One Company. Three Specialties.",
    template: "%s | APEX",
  },
  description:
    "Custom pools, premium concrete coatings, and thoughtful design and renovation. Explore the possibilities with APEX.",
};
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="marketing-site">
      <InquiryAttributionTracker />
      <a className="marketing-skip" href="#site-content">
        Skip to content
      </a>
      <MarketingHeader />
      <main id="site-content" tabIndex={-1}>
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}
