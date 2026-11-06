import { useEffect, useRef } from "react";
import "./HomeStory.css";

/** Emotional pause between the architectural hero and the design story. */
export function MemoryStory() {
  const sceneRef = useRef<HTMLElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const introRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = sceneRef.current;
    const image = imageRef.current;
    const intro = introRef.current;
    if (!scene || !image || !intro) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = true;
    let raf = 0;
    const update = () => {
      if (!active) {
        if (motion.matches) {
          image.style.removeProperty("--memory-shift");
          intro.style.removeProperty("--copy-shift");
        }
        return;
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (motion.matches) {
          image.style.setProperty("--memory-shift", "0px");
          intro.style.setProperty("--copy-shift", "0px");
          return;
        }
        const rect = scene.getBoundingClientRect();
        const travel = Math.max(1, window.innerHeight + rect.height);
        const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / travel));
        image.style.setProperty("--memory-shift", `${(progress - 0.5) * 24}px`);
        intro.style.setProperty("--copy-shift", `${(0.5 - progress) * 12}px`);
      });
    };
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting;
        if (active || motion.matches) update();
        else cancelAnimationFrame(raf);
      },
      { rootMargin: "100px 0px" },
    );
    observer?.observe(scene);
    if (!observer) active = true;
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    motion.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      motion.removeEventListener("change", update);
      observer?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section className="memory-story" aria-labelledby="memory-story-heading">
      <figure className="memory-story__scene" ref={sceneRef}>
        <img
          ref={imageRef}
          src="/media/projects/caprock-kitchen.jpg"
          alt="An outdoor kitchen prepared for an evening meal with a pool beyond"
          loading="lazy"
          decoding="async"
        />
        <div className="memory-story__intro" ref={introRef}>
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
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = true;
    let raf = 0;
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting;
        if (active || motion.matches) update();
        else cancelAnimationFrame(raf);
      },
      { rootMargin: "100px 0px" },
    );
    observer?.observe(frame);

    const update = () => {
      if (!active && !motion.matches) return;
      if (motion.matches) {
        cancelAnimationFrame(raf);
        frame.style.setProperty("--craft-inset", "0%");
        return;
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const rect = frame.getBoundingClientRect();
        const midpoint = Math.max(1, rect.height / 2 + window.innerHeight / 2);
        const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / midpoint));
        frame.style.setProperty("--craft-inset", `${18 * (1 - progress)}%`);
      });
    };

    if (!observer) active = true;
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    motion.addEventListener("change", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      motion.removeEventListener("change", update);
      observer?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section className="craft-story" aria-labelledby="craft-story-heading">
      <div className="craft-story__heading">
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
