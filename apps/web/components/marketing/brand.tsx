import Link from "next/link";
/** Original artwork from this repository's website/brand-assets and public/media history.
 * SVG viewport displays only the wordmark from the original standalone logo, not a mockup. */
export function MarketingBrand({ division }: { division?: string }) {
  return (
    <Link href="/" className="marketing-brand">
      <span className="sr-only">APEX </span>
      <img
        src="/brand/apex-lion.png"
        width="270"
        height="270"
        alt=""
        className="marketing-lion"
      />
      <span className="marketing-wordmark">
        <svg viewBox="227 37 537 116" aria-hidden="true">
          <image
            href="/brand/apex-original-logo.png"
            width="801"
            height="191"
          />
        </svg>
        <span>GETS IT DONE.™</span>
      </span>
      {division && <span className="brand-division"> {division}</span>}
      <span className="sr-only"> home</span>
    </Link>
  );
}
export function ColoredLion() {
  return <span className="colored-lion" aria-hidden="true" />;
}
