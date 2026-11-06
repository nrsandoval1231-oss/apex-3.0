import { useEffect, useRef, useState } from "react";

/**
 * Image with reserved aspect ratio (prevents CLS), lazy loading below the fold,
 * and a cinematic scale-in reveal tied to the IntersectionObserver class.
 */
export function MediaImage({
  src,
  alt,
  ratio = "16/10",
  priority = false,
  className = "",
  imgClassName = "",
}: {
  src: string;
  alt: string;
  ratio?: string;
  priority?: boolean;
  className?: string;
  imgClassName?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (priority || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisible(true);
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && (setVisible(true), io.disconnect())),
      { threshold: 0.15 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [priority]);

  return (
    <figure
      ref={ref as never}
      className={`img-frame img-reveal ${visible ? "is-visible" : ""} ${className}`}
      style={{ aspectRatio: ratio }}
    >
      <img
        src={src}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        className={imgClassName}
      />
    </figure>
  );
}
