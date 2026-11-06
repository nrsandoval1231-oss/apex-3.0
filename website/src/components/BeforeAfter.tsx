import { useCallback, useRef, useState } from "react";

/**
 * Before/after comparison slider. Works with pointer drag, touch, and
 * keyboard (arrow keys on the focused handle). Fully labeled for AT.
 */
export function BeforeAfter({
  before,
  after,
  beforeAlt,
  afterAlt,
}: {
  before: string;
  after: string;
  beforeAlt: string;
  afterAlt: string;
}) {
  const [pos, setPos] = useState(50);
  const ref = useRef<HTMLDivElement>(null);

  const updateFromClientX = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.min(100, Math.max(0, pct)));
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    updateFromClientX(e.clientX);
    const move = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div>
      <div
        ref={ref}
        className="relative select-none overflow-hidden rounded-md shadow-card"
        style={{ aspectRatio: "16/9", touchAction: "none" }}
        onPointerDown={onPointerDown}
      >
        <img src={after} alt={afterAlt} className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        >
          <img
            src={before}
            alt={beforeAlt}
            className="absolute inset-0 h-full w-full object-cover"
            draggable={false}
          />
        </div>
        <div
          className="absolute inset-y-0 w-[2px] bg-white"
          style={{ left: `${pos}%` }}
          aria-hidden="true"
        />
        <button
          type="button"
          className="ba-handle absolute top-1/2 -translate-y-1/2 -translate-x-1/2 grid h-11 w-11 place-items-center rounded-full bg-ink text-white"
          style={{ left: `${pos}%` }}
          aria-label="Before and after comparison slider. Use left and right arrow keys."
          aria-valuenow={Math.round(pos)}
          role="slider"
          aria-valuemin={0}
          aria-valuemax={100}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setPos((p) => Math.max(0, p - 5));
            if (e.key === "ArrowRight") setPos((p) => Math.min(100, p + 5));
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            onPointerDown(e);
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
          </svg>
        </button>
        <span className="absolute left-3 top-3 rounded bg-ink/70 px-2 py-1 text-xs font-bold uppercase tracking-wider text-white">
          Before
        </span>
        <span className="absolute right-3 top-3 rounded bg-apex px-2 py-1 text-xs font-bold uppercase tracking-wider text-ink-deep">
          After
        </span>
      </div>
    </div>
  );
}
