import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { MarketingHeader } from "./header";
import { MarketingFooter } from "./sections";
import "./marketing.css";

/** Public recovery page using the approved APEX shell without mounting workspace state. */
export function PublicNotFound() {
  return (
    <div className="marketing-site">
      <a className="marketing-skip" href="#site-content">
        Skip to content
      </a>
      <MarketingHeader />
      <main
        id="site-content"
        className="marketing-section marketing-inner-page"
        style={{ paddingTop: "clamp(130px, 12vw, 170px)", minHeight: "80vh" }}
        tabIndex={-1}
      >
        <p className="m-kicker">404 · APEX</p>
        <h1>Page not found</h1>
        <p>
          We couldn’t find that page. Return to APEX to explore our services and
          possibilities for your space.
        </p>
        <Link className="m-button m-button-primary" href="/">
          <ArrowLeft size={18} />
          Back to APEX
        </Link>
      </main>
      <MarketingFooter />
    </div>
  );
}
