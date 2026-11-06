import { useEffect, useRef } from "react";
import "./HomeStory.css";

/** An editorial pause between the architectural hero and the design details. */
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
      if (!active && !motion.matches) return;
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
        image.style.setProperty("--memory-shift", `${(progress - 0.5) * 20}px`);
        intro.style.setProperty("--copy-shift", `${(0.5 - progress) * 10}px`);
      });
    };
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting;
        if (active || motion.matches) update();
        else cancelAnimationFrame(raf);
      },
      { rootMargin: "120px 0px" },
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
    <section id="backyard-story" className="memory-story" aria-labelledby="memory-story-heading">
      <figure className="memory-story__scene" ref={sceneRef}>
        <img
          ref={imageRef}
          src="/media/projects/caprock-kitchen.jpg"
          alt="An outdoor kitchen set for an evening meal, with a pool beyond"
          loading="lazy"
          decoding="async"
        />
        <div className="memory-story__intro" ref={introRef}>
          <h2 id="memory-story-heading">Someday, they’ll call these the good old days.</h2>
          <div className="memory-story__copy">
            <p>The first cannonball. The summer birthdays. The evenings nobody wanted to end.</p>
            <p>The best moments aren’t planned. They’re lived.</p>
            <p>And they start right here.</p>
          </div>
        </div>
        <figcaption>Concept imagery · A separate outdoor-living setting.</figcaption>
      </figure>
    </section>
  );
}

const materialStudies = [
  {
    src: "/media/detail-water.jpg",
    alt: "Light moving across the pool water",
    label: "Water",
  },
  {
    src: "/media/detail-stone.jpg",
    alt: "Natural stone selected for its color and texture",
    label: "Stone",
  },
  {
    src: "/media/detail-light.jpg",
    alt: "Warm light washing across an outdoor surface",
    label: "Light",
  },
  {
    src: "/media/detail-tile.jpg",
    alt: "Close study of pool tile and its precise finish",
    label: "Finish",
  },
];

/** Scroll expands the architectural detail; material studies remain static. */
export function CraftsmanshipStory() {
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = true;
    let raf = 0;
    const update = () => {
      if (!active && !motion.matches) return;
      cancelAnimationFrame(raf);
      if (motion.matches) {
        frame.style.setProperty("--craft-inset", "0%");
        return;
      }
      raf = requestAnimationFrame(() => {
        const rect = frame.getBoundingClientRect();
        const midpoint = Math.max(1, rect.height / 2 + window.innerHeight / 2);
        const progress = Math.min(1, Math.max(0, (window.innerHeight - rect.top) / midpoint));
        frame.style.setProperty("--craft-inset", `${18 * (1 - progress)}%`);
      });
    };
    const observer = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting;
        if (active || motion.matches) update();
        else cancelAnimationFrame(raf);
      },
      { rootMargin: "120px 0px" },
    );
    observer?.observe(frame);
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
        <span className="craft-story__eyebrow">Made to feel right. Built to last.</span>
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
          <span className="craft-story__frame-label">The edge of every detail</span>
        </div>
      </div>
      <div className="craft-story__studies" aria-label="Material details">
        {materialStudies.map((study, index) => (
          <figure className={`craft-story__study craft-story__study--${index + 1}`} key={study.label}>
            <img src={study.src} alt={study.alt} loading="lazy" decoding="async" />
            <figcaption><span>0{index + 1}</span>{study.label}</figcaption>
          </figure>
        ))}
      </div>
      <p className="craft-story__disclosure">Concept imagery · Separate architectural and material studies.</p>
    </section>
  );
}
