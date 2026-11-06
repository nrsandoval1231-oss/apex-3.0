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
    let isVisible = true;

    const paint = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (reducedMotion.matches) {
          image.style.transform = "none";
          image.style.willChange = "auto";
          return;
        }

        const bounds = hero.getBoundingClientRect();
        const mobile = window.matchMedia("(max-width: 640px), (max-height: 500px)").matches;
        const travel = mobile ? bounds.height : Math.max(bounds.height - window.innerHeight, window.innerHeight * 0.35);
        const progress = Math.min(1, Math.max(0, -bounds.top / Math.max(travel, 1)));
        const scale = 1.015 + progress * (mobile ? 0.02 : 0.065);
        const offset = progress * (mobile ? 3 : 14);
        image.style.transform = `translate3d(0, ${offset}px, 0) scale(${scale})`;
        image.style.willChange = "transform";
      });
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        isVisible = entry.isIntersecting;
        if (isVisible && !reducedMotion.matches) {
          window.addEventListener("scroll", paint, { passive: true });
          window.addEventListener("resize", paint);
          paint();
        } else {
          window.removeEventListener("scroll", paint);
          window.removeEventListener("resize", paint);
          cancelAnimationFrame(frame);
          image.style.willChange = "auto";
        }
      });
      observer.observe(hero);
    } else if (!reducedMotion.matches) {
      window.addEventListener("scroll", paint, { passive: true });
      window.addEventListener("resize", paint);
      paint();
    }

    const onMotionPreferenceChange = (event: MediaQueryListEvent) => {
      if (event.matches || !isVisible) {
        window.removeEventListener("scroll", paint);
        window.removeEventListener("resize", paint);
        cancelAnimationFrame(frame);
        image.style.transform = "none";
        image.style.willChange = "auto";
      } else {
        window.addEventListener("scroll", paint, { passive: true });
        window.addEventListener("resize", paint);
        paint();
      }
    };
    reducedMotion.addEventListener("change", onMotionPreferenceChange);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", paint);
      window.removeEventListener("resize", paint);
      reducedMotion.removeEventListener("change", onMotionPreferenceChange);
    };
  }, []);

  return (
    <section ref={heroRef} className="cinematic-hero" aria-labelledby="cinematic-hero-title">
      <div className="cinematic-hero__stage">
      <div className="cinematic-hero__visual" aria-hidden="true">
        <img
          ref={imageRef}
          className="cinematic-hero__image"
          src="/media/living-backyard-hero.webp"
          srcSet="/media/living-backyard-hero-1280.webp 1280w, /media/living-backyard-hero.webp 1672w"
          sizes="100vw"
          alt=""
          fetchPriority="high"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
        <div className="cinematic-hero__shade" />
      </div>

      <div className="cinematic-hero__inner">
        <div className="cinematic-hero__copy">
          <h1 id="cinematic-hero-title" className="cinematic-hero__title">
            Build the backyard.<br />Create the memories.
          </h1>
          <div className="cinematic-hero__rule" aria-hidden="true" />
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
              Explore Projects <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </div>
      <a className="cinematic-hero__scroll" href="#backyard-story">
        <span>Scroll to explore</span><span aria-hidden="true">↓</span>
      </a>
      <p className="cinematic-hero__disclosure">Concept imagery · A vision for your backyard.</p>
      <div className="cinematic-hero__edge" aria-hidden="true" />
      </div>
    </section>
  );
}
