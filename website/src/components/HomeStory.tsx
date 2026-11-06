import { useEffect, useRef } from "react";
import "./HomeStory.css";

/** Emotional pause between the architectural hero and the design story. */
export function MemoryStory() {
  return (
    <section className="memory-story" aria-labelledby="memory-story-heading">
      <figure className="memory-story__scene">
        <img
          src="/media/projects/caprock-kitchen.jpg"
          alt="An outdoor kitchen prepared for an evening meal with a pool beyond"
          loading="lazy"
          decoding="async"
        />
        <div className="memory-story__intro">
          <p className="memory-story__eyebrow">The moments that stay</p>
          <h2 id="memory-story-heading">Someday, they’ll call these the good old days.</h2>
          <p className="memory-story__copy">
            The first cannonball. The summer birthdays. The evenings nobody wanted to end. The best
            moments aren’t planned. They’re lived. And they start right here.
          </p>
        </div>
        <figcaption>Concept imagery · A different perspective on outdoor living.</figcaption>
      </figure>
    </section>
  );
}

/** Material-focused transition; scroll changes only a CSS variable on the frame. */
export function CraftsmanshipStory() {
  const sectionRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const frame = frameRef.current;
    if (!section || !frame) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting;
        if (active) update();
        else cancelAnimationFrame(raf);
      },
      { rootMargin: "100px 0px" },
    );
    observer.observe(section);

    let raf = 0;
    const update = () => {
      if (!active) return;
      if (motion.matches) {
        cancelAnimationFrame(raf);
        frame.style.setProperty("--craft-inset", "0%");
        return;
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = frame.getBoundingClientRect();
        const range = Math.max(1, window.innerHeight * 0.75);
        const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / range));
        frame.style.setProperty("--craft-inset", `${11 * (1 - progress)}%`);
      });
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    motion.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      motion.removeEventListener("change", update);
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section className="craft-story" ref={sectionRef} aria-labelledby="craft-story-heading">
      <div className="craft-story__heading">
        <p className="craft-story__eyebrow">Considered in every detail</p>
        <h2 id="craft-story-heading">Beautifully designed. Built for a lifetime.</h2>
      </div>
      <div className="craft-story__bleed">
        <div className="craft-story__frame" ref={frameRef}>
          <img
            src="/media/detail-coping.jpg"
            alt="Close view of carefully finished stone coping beside a pool"
            loading="lazy"
            decoding="async"
          />
        </div>
      </div>
      <p className="craft-story__disclosure">Concept imagery · Material detail study.</p>
    </section>
  );
}
