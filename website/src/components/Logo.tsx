/** Apex geometric lion mark, redrawn as inline SVG from the brand asset. */
export function LionMark({ className = "w-9 h-9", stroke = "currentColor" }: { className?: string; stroke?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="none" aria-hidden="true" className={className}>
      <g stroke={stroke} strokeWidth="6" strokeLinejoin="round" strokeLinecap="round">
        {/* crown / top of mane */}
        <path d="M14 14 L50 8 L86 14 L92 44 L72 38 L72 60 L56 72 L44 72 L28 60 L28 38 L8 44 Z" />
        {/* inner face */}
        <path d="M38 34 L50 30 L62 34 L62 48 L50 56 L38 48 Z" />
        {/* muzzle */}
        <path d="M50 56 L50 70" />
        <path d="M36 84 L50 78 L64 84" />
      </g>
    </svg>
  );
}

export function Logo({ alt = "Apex Designer Pools" }: { dark?: boolean; alt?: string }) {
  return (
    <span className="inline-flex items-center">
      <img
        src="/media/apex-logo-approved.png"
        alt={alt}
        width="308"
        height="82"
        className="block h-auto w-40 sm:w-44 md:w-48"
      />
    </span>
  );
}
