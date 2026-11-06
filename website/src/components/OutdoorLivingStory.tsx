import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { outdoorChapters } from "../data/outdoorStory";
import "./OutdoorLivingStory.css";

type ChapterId = (typeof outdoorChapters)[number]["id"];

gsap.registerPlugin(ScrollTrigger);

function waitForImage(image: HTMLImageElement, signal: AbortSignal): Promise<boolean> {
  const loaded = image.complete
    ? Promise.resolve(image.naturalWidth > 0)
    : new Promise<boolean>((resolve) => {
        const finish = (success: boolean) => {
          image.removeEventListener("load", onLoad);
          image.removeEventListener("error", onError);
          signal.removeEventListener("abort", onAbort);
          resolve(success);
        };
        const onLoad = () => finish(image.naturalWidth > 0);
        const onError = () => finish(false);
        const onAbort = () => finish(false);
        image.addEventListener("load", onLoad, { once: true });
        image.addEventListener("error", onError, { once: true });
        signal.addEventListener("abort", onAbort, { once: true });
      });

  return loaded.then(async (success) => {
    if (!success) return false;
    try {
      await image.decode();
      return true;
    } catch {
      return false;
    }
  });
}

export function OutdoorLivingStory() {
  const rootRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRefs = useRef<(HTMLElement | null)[]>([]);
  const [activeChapter, setActiveChapter] = useState<ChapterId>(outdoorChapters[0].id);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    const stage = stageRef.current;
    if (!root || !stage) return;

    let disposed = false;
    const imageLoadController = new AbortController();
    let media: gsap.MatchMedia | undefined;
    const images = Array.from(root.querySelectorAll<HTMLImageElement>(".outdoor-story__image"));
    images.forEach((image) => {
      image.loading = "eager";
      image.fetchPriority = image === images[0] ? "high" : "low";
    });

    Promise.all([document.fonts?.ready ?? Promise.resolve(), ...images.map((image) => waitForImage(image, imageLoadController.signal))]).then((results) => {
      if (disposed) return;
      const mediaReady = results.slice(1).every(Boolean);
      // Never replace a stacked scene the visitor has already scrolled into while media loaded.
      if (!mediaReady || root.getBoundingClientRect().top < 0) {
        root.dataset.storyReady = "true";
        return;
      }

      media = gsap.matchMedia(root);
      media.add(
        "(min-width: 1024px) and (min-height: 640px) and (min-width: 64em) and (min-height: 40em) and (prefers-reduced-motion: no-preference)",
        () => {
          if (disposed || panelRefs.current.length !== outdoorChapters.length) return;

          const panels = panelRefs.current.filter((panel): panel is HTMLElement => panel !== null);
          if (panels.length !== outdoorChapters.length) return;
          const stageImages = panels.map((panel) => panel.querySelector<HTMLElement>(".outdoor-story__image"));
          const copyBlocks = panels.map((panel) => panel.querySelector<HTMLElement>(".outdoor-story__copy"));
          if (stageImages.some((image) => !image) || copyBlocks.some((copy) => !copy)) return;

          root.dataset.storyReady = "true";
          root.dataset.outdoorMode = "pinned";
          setPinned(true);

          let timeline: gsap.core.Timeline;
          const syncChapter = () => {
            if (!timeline) return;
            const time = timeline.time();
            const index = outdoorChapters.reduce((active, chapter, chapterIndex) =>
              time + 0.001 >= (timeline.labels[chapter.id] ?? Number.POSITIVE_INFINITY) ? chapterIndex : active, 0);
            const chapter = outdoorChapters[index];
            const focusedPanel = panels.find((panel) => panel.contains(document.activeElement));
            if (focusedPanel && focusedPanel !== panels[index]) {
              root.querySelector<HTMLButtonElement>(`[data-chapter-control="${chapter.id}"]`)?.focus({ preventScroll: true });
            }
            root.dataset.activeChapter = chapter.id;
            setActiveChapter((current) => current === chapter.id ? current : chapter.id);
          };
          timeline = gsap.timeline({
            defaults: { ease: "none" },
            onUpdate: syncChapter,
            scrollTrigger: {
              trigger: root,
              pin: stage,
              start: "top top",
              end: () => `+=${window.innerHeight * 2}`,
              scrub: 0.2,
              invalidateOnRefresh: true,
              onRefresh: (trigger) => {
                if (!timeline) return;
                timeline.totalProgress(trigger.progress, false);
                syncChapter();
              },
            },
          });

          panels.forEach((panel, index) => {
            const isFirst = index === 0;
            gsap.set(panel, { autoAlpha: isFirst ? 1 : 0 });
            gsap.set(stageImages[index], { scale: index === 2 ? 1.06 : 1, xPercent: index === 1 ? 1 : 0 });
            gsap.set(copyBlocks[index], { autoAlpha: isFirst ? 1 : 0, y: isFirst ? 0 : 12 });
          });

          timeline.addLabel(outdoorChapters[0].id, 0);
          timeline.to(stageImages[0], { xPercent: -1.1, duration: 0.22 }, 0.73);
          timeline.to(stageImages[1], { xPercent: 0, duration: 0.22 }, 0.73);
          timeline.to(copyBlocks[0], { autoAlpha: 0, y: -10, duration: 0.1 }, 0.73);
          timeline.to(copyBlocks[1], { autoAlpha: 1, y: 0, duration: 0.1 }, 0.85);
          timeline.to(panels[0], { autoAlpha: 0, duration: 0.22 }, 0.73);
          timeline.to(panels[1], { autoAlpha: 1, duration: 0.22 }, 0.73);
          timeline.addLabel(outdoorChapters[1].id, 0.95);

          timeline.to(stageImages[1], { xPercent: -1.1, duration: 0.25 }, 1.7);
          timeline.fromTo(stageImages[2], { scale: 1.06 }, { scale: 1, duration: 0.25 }, 1.7);
          timeline.to(copyBlocks[1], { autoAlpha: 0, y: -10, duration: 0.11 }, 1.7);
          timeline.to(copyBlocks[2], { autoAlpha: 1, y: 0, duration: 0.12 }, 1.83);
          timeline.to(panels[1], { autoAlpha: 0, duration: 0.25 }, 1.7);
          timeline.to(panels[2], { autoAlpha: 1, duration: 0.25 }, 1.7);
          timeline.addLabel(outdoorChapters[2].id, 1.95);

          // Keep the final composition still while its invitation remains available.
          timeline.to({}, { duration: 0.75 });

          let refreshFrame = 0;
          const onResize = () => {
            cancelAnimationFrame(refreshFrame);
            refreshFrame = requestAnimationFrame(() => ScrollTrigger.refresh());
          };
          window.addEventListener("resize", onResize, { passive: true });
          document.fonts?.addEventListener("loadingdone", onResize);
          images.forEach((image) => {
            image.addEventListener("load", onResize);
            image.addEventListener("error", onResize);
          });
          requestAnimationFrame(() => !disposed && ScrollTrigger.refresh());

          return () => {
            cancelAnimationFrame(refreshFrame);
            window.removeEventListener("resize", onResize);
            document.fonts?.removeEventListener("loadingdone", onResize);
            images.forEach((image) => {
              image.removeEventListener("load", onResize);
              image.removeEventListener("error", onResize);
            });
            timeline.scrollTrigger?.kill();
            timeline.kill();
            gsap.set(panels, { clearProps: "opacity,visibility" });
            gsap.set(stageImages, { clearProps: "transform" });
            gsap.set(copyBlocks, { clearProps: "opacity,visibility,transform" });
            root.dataset.outdoorMode = "static";
            root.dataset.activeChapter = outdoorChapters[0].id;
            setPinned(false);
            setActiveChapter(outdoorChapters[0].id);
          };
        },
      );
      root.dataset.storyReady = "true";
    }).catch(() => {
      if (!disposed) root.dataset.storyReady = "true";
    });

    return () => {
      disposed = true;
      imageLoadController.abort();
      media?.revert();
      root.dataset.outdoorMode = "static";
      root.dataset.activeChapter = outdoorChapters[0].id;
      setPinned(false);
    };
  }, []);

  const goToChapter = (id: ChapterId) => {
    const root = rootRef.current;
    const trigger = root ? ScrollTrigger.getAll().find((item) => item.trigger === root) : undefined;
    const chapterIndex = outdoorChapters.findIndex((chapter) => chapter.id === id);

    if (trigger) {
      const timeline = trigger.animation as gsap.core.Timeline | undefined;
      const labelTime = timeline?.labels[id] ?? 0;
      const progress = timeline?.duration() ? (labelTime + 0.05) / timeline.duration() : chapterIndex / (outdoorChapters.length - 1);
      window.scrollTo({ top: trigger.start + (trigger.end - trigger.start) * progress, behavior: "instant" as ScrollBehavior });
      return;
    }

    root?.querySelector<HTMLElement>(`[data-chapter="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <section
      id="outdoor-story"
      ref={rootRef}
      className="outdoor-story"
      data-outdoor-mode={pinned ? "pinned" : "static"}
      data-story-ready="false"
      data-active-chapter={activeChapter}
      aria-label="Outdoor living story"
    >
      <div ref={stageRef} className="outdoor-story__stage">
        <nav className="outdoor-story__rail" aria-label="Outdoor living chapters">
          {outdoorChapters.map((chapter) => (
            <button
              key={chapter.id}
              type="button"
              aria-label={`Show ${chapter.label} chapter`}
              aria-current={activeChapter === chapter.id ? "step" : undefined}
              data-chapter-control={chapter.id}
              onClick={() => goToChapter(chapter.id)}
            >
              {chapter.label}
            </button>
          ))}
        </nav>
        <div className="outdoor-story__panels">
          {outdoorChapters.map((chapter, index) => (
            <article
              key={chapter.id}
              className="outdoor-story__panel"
              data-chapter={chapter.id}
              aria-hidden={pinned && activeChapter !== chapter.id}
              ref={(element) => {
                panelRefs.current[index] = element;
                if (!element) return;
                if (pinned && activeChapter !== chapter.id) element.setAttribute("inert", "");
                else element.removeAttribute("inert");
              }}
            >
              <div className="outdoor-story__copy">
                <p className="outdoor-story__eyebrow">{chapter.label}<span className="outdoor-story__study-note"> · Separate concept study</span></p>
                <h2>{chapter.title}</h2>
                <p className="outdoor-story__body">{chapter.copy}</p>
                {"cta" in chapter && chapter.cta && (
                  <Link className="outdoor-story__cta" to={chapter.cta.to}>{chapter.cta.label}</Link>
                )}
              </div>
              <figure className="outdoor-story__figure">
                <img
                  className="outdoor-story__image"
                  src={chapter.image}
                  alt={chapter.imageAlt}
                  style={{ objectPosition: chapter.position }}
                  loading={index === 0 ? "eager" : "lazy"}
                  decoding="async"
                />
              </figure>
            </article>
          ))}
        </div>
        <p className="outdoor-story__disclosure">Concept imagery · Separate design studies, not a single completed project.</p>
      </div>
    </section>
  );
}
