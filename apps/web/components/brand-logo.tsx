import Link from "next/link";
import "./shell-brand.css";

/** Displays the approved Designer Pools logo directly from the supplied brand sheet. */
export function BrandLogo() {
  return (
    <Link href="/today" className="brand-logo" aria-label="APEX Designer Pools home">
      <svg
        className="brand-logo-art"
        viewBox="974 164 286 92"
        role="img"
        aria-label="APEX Designer Pools"
        focusable="false"
      >
        <image
          href="/brand/apex-brand-kit.jpg"
          width="1280"
          height="853"
          preserveAspectRatio="none"
        />
      </svg>
    </Link>
  );
}
