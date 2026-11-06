import { useEffect, useId, useRef, useState } from "react";
import { useReducedMotion } from "./Reveal";

/**
 * Shows a concept plan against an illustrative finished space. Scroll-linked
 * inspection remains the default; callers can opt into a manual range control.
 */
export function PlanToReality({
  image,
  imageAlt,
  plan,
  planAlt,
  scrollLinked = true,
}: {
  image: string;
  imageAlt: string;
  plan: string;
  planAlt: string;
  scrollLinked?: boolean;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(scrollLinked ? 0 : 0.5); // 0..1..0 curve
  const [manualProgress, setManualProgress] = useState<number | null>(null);
  const resumeFrame = useRef(0);
  const [resumeProgress, setResumeProgress] = useState<number | null>(null);
  const inspectedProgress = manualProgress ?? resumeProgress ?? progress;
  const sliderId = useId();

  const resumeToScroll = () => {
    if (!scrollLinked) return;
    const el = ref.current;
    if (!el) { setManualProgress(null); return; }
    cancelAnimationFrame(resumeFrame.current);
    const from = manualProgress ?? progress;
    setManualProgress(null);
    const start = performance.now();
    const animate = (now: number) => {
      const rect = el.getBoundingClientRect();
      const raw = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / (window.innerHeight + rect.height)));
      const target = Math.min(1, Math.max(0, (raw < 0.5 ? raw * 2 : (1 - raw) * 2) * 1.15));
      const t = Math.min(1, (now - start) / 240);
      const eased = t * t * (3 - 2 * t);
      const next = from + (target - from) * eased;
      setResumeProgress(next);
      if (t < 1) resumeFrame.current = requestAnimationFrame(animate);
      else { setProgress(next); setResumeProgress(null); }
    };
    setResumeProgress(from);
    resumeFrame.current = requestAnimationFrame(animate);
  };
  const holdManual = () => {
    cancelAnimationFrame(resumeFrame.current);
    setResumeProgress(null);
    setManualProgress((current) => current ?? inspectedProgress);
  };
  const beginPointerManual = (event: React.PointerEvent<HTMLInputElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    holdManual();
  };
  const changeManual = (value: number) => {
    cancelAnimationFrame(resumeFrame.current);
    setResumeProgress(null);
    setManualProgress(value);
  };

  useEffect(() => {
    if (reduced || !scrollLinked || manualProgress !== null || resumeProgress !== null) return;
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
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [reduced, scrollLinked, manualProgress, resumeProgress]);

  useEffect(() => () => cancelAnimationFrame(resumeFrame.current), []);
  useEffect(() => {
    if (!reduced) return;
    cancelAnimationFrame(resumeFrame.current);
    setResumeProgress(null);
    setManualProgress(null);
  }, [reduced]);

  if (reduced) {
    return (
      <div className="grid gap-6 md:grid-cols-2">
        <figure className="img-frame rounded-md" style={{ aspectRatio: "4/3" }}>
          <img src={plan} alt={planAlt} loading="lazy" decoding="async" />
          <figcaption className="sr-only">Concept plan illustration; geometry may differ from the illustrative completed-space image.</figcaption>
        </figure>
        <figure className="img-frame rounded-md" style={{ aspectRatio: "4/3" }}>
          <img src={image} alt={imageAlt} loading="lazy" decoding="async" />
          <figcaption className="sr-only">Illustrative completed space.</figcaption>
        </figure>
      </div>
    );
  }

  return (
    <div>
      <div
        ref={ref}
        className="relative overflow-hidden rounded-md shadow-soft"
        style={{ aspectRatio: "16/9", ["--plan-progress" as string]: `${inspectedProgress * 100}%` }}
      >
        <img src={image} alt={imageAlt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />
        <div className="plan-layer absolute inset-0">
          <img src={plan} alt={planAlt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />
        </div>
        <div
          className="absolute inset-y-0 w-[2px] bg-apex/80"
          style={{ left: `${inspectedProgress * 100}%`, opacity: inspectedProgress > 0.02 && inspectedProgress < 0.98 ? 1 : 0 }}
          aria-hidden="true"
        />
        <div className="absolute bottom-4 left-4 flex gap-2 text-[0.7rem] font-bold uppercase tracking-[0.18em]">
          <span className={`rounded px-2.5 py-1.5 transition-colors ${inspectedProgress < 0.5 ? "bg-apex text-ink-deep" : "bg-ink/70 text-white/70"}`}>
            Reality
          </span>
          <span className={`rounded px-2.5 py-1.5 transition-colors ${inspectedProgress >= 0.5 ? "bg-apex text-ink-deep" : "bg-ink/70 text-white/70"}`}>
            Plan
          </span>
        </div>
      </div>
      <p className="sr-only">Concept plan and illustrative completed space are examples and may not share exact geometry.</p>
      <label className="mt-3 block text-sm font-semibold text-current opacity-80" htmlFor={sliderId}>Inspect concept plan and illustrative completed space</label>
      <input
        id={sliderId}
        type="range"
        min="0"
        max="100"
        value={Math.round(inspectedProgress * 100)}
        aria-valuetext={`${Math.round(inspectedProgress * 100)}% concept plan visible`}
        onFocus={holdManual}
        onPointerDown={beginPointerManual}
        onChange={(e) => changeManual(Number(e.target.value) / 100)}
        onBlur={resumeToScroll}
        onPointerCancel={resumeToScroll}
        className="min-h-11 w-full accent-apex"
      />
    </div>
  );
}
