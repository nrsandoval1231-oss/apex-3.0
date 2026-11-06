import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import "./CinematicHero.css";

export function CinematicHero() {
  const heroRef = useRef<HTMLElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const hero = heroRef.current;
    const image = imageRef.current;
    if (!hero || !image) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;

    const paint = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (reducedMotion.matches) {
          image.style.transform = "none";
          return;
        }

        const bounds = hero.getBoundingClientRect();
        const progress = Math.min(1, Math.max(0, -bounds.top / Math.max(bounds.height, 1)));
        const scale = 1.025 + progress * 0.03;
        const offset = progress * 8;
        image.style.transform = `translate3d(0, ${offset}px, 0) scale(${scale})`;
      });
    };

    if (!reducedMotion.matches) {
      window.addEventListener("scroll", paint, { passive: true });
      window.addEventListener("resize", paint);
      paint();
    }

    const onMotionPreferenceChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        window.removeEventListener("scroll", paint);
        window.removeEventListener("resize", paint);
        cancelAnimationFrame(frame);
        image.style.transform = "none";
      } else {
        window.addEventListener("scroll", paint, { passive: true });
        window.addEventListener("resize", paint);
        paint();
      }
    };
    reducedMotion.addEventListener("change", onMotionPreferenceChange);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", paint);
      window.removeEventListener("resize", paint);
      reducedMotion.removeEventListener("change", onMotionPreferenceChange);
    };
  }, []);

  return (
    <section ref={heroRef} className="cinematic-hero" aria-labelledby="cinematic-hero-title">
      <div className="cinematic-hero__visual" aria-hidden="true">
        <img
          ref={imageRef}
          className="cinematic-hero__image"
          src="/media/hero-dusk.jpg"
          alt=""
          fetchPriority="high"
          decoding="async"
        />
        <div className="cinematic-hero__shade" />
      </div>

      <div className="cinematic-hero__inner">
        <div className="cinematic-hero__copy">
          <p className="cinematic-hero__eyebrow">Apex Designer Pools · South Plains, Texas</p>
          <h1 id="cinematic-hero-title" className="cinematic-hero__title">
            Build the backyard.<br />Create the memories.
          </h1>
          <p className="cinematic-hero__support">
            Thoughtfully designed pools and outdoor living spaces for the moments that matter most.
          </p>
          <div className="cinematic-hero__actions">
            <Link className="cinematic-hero__primary" to="/planner">
              Design My Backyard
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
                <path d="M4 12 12 4M5 4h7v7" />
              </svg>
            </Link>
            <Link className="cinematic-hero__secondary" to="/projects">
              Explore projects <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </div>
      <div className="cinematic-hero__edge" aria-hidden="true" />
    </section>
  );
}
