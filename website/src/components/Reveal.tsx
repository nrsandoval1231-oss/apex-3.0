import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

const StaticRevealContext = createContext(false);

/** Keeps a page's content in the normal document flow without reveal observation or motion. */
export function StaticReveals({ children }: { children: ReactNode }) {
  return <StaticRevealContext.Provider value>{children}</StaticRevealContext.Provider>;
}

/** Adds a brief entrance when the element enters the viewport. Content stays visible by default. */
export function Reveal({
  children,
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "section" | "figure" | "li" | "span";
}) {
  const staticMode = useContext(StaticRevealContext);
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (staticMode) return;
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisible(true);
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            setVisible(true);
            io.disconnect();
          }
        });
      },
      { threshold: 0.01, rootMargin: "160px 0px 160px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [staticMode]);

  if (staticMode) {
    return <Tag className={`reveal-static ${className}`}>{children}</Tag>;
  }

  return (
    <Tag
      ref={ref as never}
      className={`reveal ${visible ? "is-visible" : ""} ${className}`}
    >
      {children}
    </Tag>
  );
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const fn = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);
  return reduced;
}
