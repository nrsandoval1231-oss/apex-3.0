import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "./Reveal";

/**
 * Signature "plan to reality" scroll transition.
 * A photo crossfades into its architectural linework (SVG) through a
 * scroll-linked clip mask, then returns. With reduced motion (or without
 * JS scroll), a static side-by-side fallback renders.
 */
export function PlanToReality({
  image,
  imageAlt,
  plan,
  planAlt,
}: {
  image: string;
  imageAlt: string;
  plan: string;
  planAlt: string;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0); // 0..1..0 curve

  useEffect(() => {
    if (reduced) return;
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const vh = window.innerHeight;
        // progress of section through viewport: 0 at entry, 1 at exit
        const raw = Math.min(1, Math.max(0, (vh - rect.top) / (vh + rect.height)));
        // triangle curve: in then out
        const tri = raw < 0.5 ? raw * 2 : (1 - raw) * 2;
        setProgress(Math.min(1, Math.max(0, tri * 1.15)));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [reduced]);

  if (reduced) {
    return (
      <div className="grid gap-6 md:grid-cols-2">
        <figure className="img-frame rounded-md" style={{ aspectRatio: "4/3" }}>
          <img src={plan} alt={planAlt} loading="lazy" decoding="async" />
          <figcaption className="sr-only">Architectural plan</figcaption>
        </figure>
        <figure className="img-frame rounded-md" style={{ aspectRatio: "4/3" }}>
          <img src={image} alt={imageAlt} loading="lazy" decoding="async" />
        </figure>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="relative overflow-hidden rounded-md shadow-soft"
      style={{ aspectRatio: "16/9", ["--plan-progress" as string]: `${progress * 100}%` }}
      role="img"
      aria-label={`${imageAlt} — transitioning between the finished space and its architectural plan`}
    >
      <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className="plan-layer absolute inset-0">
        <img src={plan} alt="" className="absolute inset-0 h-full w-full object-cover" />
      </div>
      <div
        className="absolute inset-y-0 w-[2px] bg-apex/80"
        style={{ left: `${progress * 100}%`, opacity: progress > 0.02 && progress < 0.98 ? 1 : 0 }}
        aria-hidden="true"
      />
      <div className="absolute bottom-4 left-4 flex gap-2 text-[0.7rem] font-bold uppercase tracking-[0.18em]">
        <span
          className={`rounded px-2.5 py-1.5 transition-colors ${
            progress < 0.5 ? "bg-apex text-ink-deep" : "bg-ink/70 text-white/70"
          }`}
        >
          Reality
        </span>
        <span
          className={`rounded px-2.5 py-1.5 transition-colors ${
            progress >= 0.5 ? "bg-apex text-ink-deep" : "bg-ink/70 text-white/70"
          }`}
        >
          Plan
        </span>
      </div>
    </div>
  );
}
