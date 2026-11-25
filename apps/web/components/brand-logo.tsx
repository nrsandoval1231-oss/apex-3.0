import Link from "next/link";
import "./shell-brand.css";

/** The website's header lockup (MarketingBrand): the original lion and APEX wordmark
 * from public/brand, shown in white, with the Designer Pools division label. */
export function BrandLogo() {
  return (
    <Link
      href="/today"
      className="brand-logo"
      aria-label="APEX Designer Pools home"
    >
      <img
        src="/brand/apex-lion.png"
        width="270"
        height="270"
        alt=""
        className="brand-logo-lion"
      />
      <span className="brand-logo-wordmark" aria-hidden="true">
        <svg viewBox="227 37 537 116" focusable="false">
          <image
            href="/brand/apex-original-logo.png"
            width="801"
            height="191"
          />
        </svg>
        <span>GETS IT DONE.™</span>
      </span>
      <span className="brand-logo-division" aria-hidden="true">
        Designer
        <br />
        Pools
      </span>
    </Link>
  );
}
