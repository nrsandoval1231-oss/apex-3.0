"use client";
import { useEffect, useState, useRef, type KeyboardEvent } from "react";
import Link from "next/link";
import { ArrowRight, Pause, Play } from "lucide-react";
import { scenes } from "./data";
import { StockImage } from "./stock-image";
export function HeroCarousel() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visited, setVisited] = useState([0]);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const touchStart = useRef<number | null>(null);
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    setPlaying(!motion.matches);
    const onMotion = () => setPlaying(!motion.matches);
    const onVisibility = () => setVisible(!document.hidden);
    motion.addEventListener("change", onMotion);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      motion.removeEventListener("change", onMotion);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  useEffect(() => {
    if (!playing || !visible || hovered || focused) return;
    const timer = setTimeout(() => {
      const next = (active + 1) % scenes.length;
      setVisited((v) => (v.includes(next) ? v : [...v, next]));
      setActive(next);
    }, 7000);
    return () => clearTimeout(timer);
  }, [active, playing, visible, hovered, focused]);
  function select(index: number, focus = false) {
    setVisited((v) => (v.includes(index) ? v : [...v, index]));
    setActive(index);
    setPlaying(false);
    if (focus) buttons.current[index]?.focus();
  }
  function onKey(event: KeyboardEvent) {
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? (active + 1) % scenes.length
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? (active + scenes.length - 1) % scenes.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? scenes.length - 1
              : null;
    if (next !== null) {
      event.preventDefault();
      select(next, true);
    }
  }
  const scene = scenes[active];
  return (
    <section
      className={`marketing-hero theme-${scene.theme}`}
      aria-label="APEX possibilities"
      aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      onTouchStart={(e) => {
        touchStart.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        if (
          start !== null &&
          Math.abs(start - e.changedTouches[0].clientX) > 65
        )
          select((active + (start > e.changedTouches[0].clientX ? 1 : scenes.length - 1)) % scenes.length);
        touchStart.current = null;
      }}
    >
      <div className="hero-images" aria-hidden="true">
        {visited.map((index) => (
          <div
            key={index}
            className={`hero-image ${active === index ? "is-active" : ""}`}
          >
            <StockImage
              image={scenes[index].image}
              priority={index === 0}
              decorative
              portrait
            />
          </div>
        ))}
      </div>
      <div className="hero-shade" />
      <div
        className="hero-content"
        aria-live={playing ? "off" : "polite"}
        aria-atomic="true"
      >
        <p className="m-eyebrow">
          <span />
          {scene.eyebrow}
        </p>
        <h1>{scene.headline}</h1>
        <p className="hero-description">{scene.description}</p>
        <div className="hero-actions">
          <Link className="m-button m-button-primary" href={scene.href}>
            {scene.cta}
            <ArrowRight size={21} />
          </Link>
          <Link className="m-button m-button-outline" href="/inspiration">
            Find Inspiration
          </Link>
        </div>
      </div>
      <div
        className="scene-selector"
        role="group"
        aria-label="Choose hero scene"
        onKeyDown={onKey}
      >
        {scenes.map((item, index) => (
          <button
            key={item.name}
            ref={(el) => {
              buttons.current[index] = el;
            }}
            onClick={() => select(index)}
            aria-label={`Show ${item.name} scene`}
            aria-pressed={active === index}
          >
            <span className="scene-node" />
            <span>{item.name}</span>
          </button>
        ))}
      </div>
      <div className="carousel-controls">
        <button
          className="carousel-play"
          onClick={() => {
            setPlaying((p) => !p);
            setHovered(false);
            setFocused(false);
          }}
          aria-label={playing ? "Pause slideshow" : "Play slideshow"}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <div className="scene-dots" role="group" aria-label="Slide controls">
          {scenes.map((item, i) => (
            <button
              key={item.name}
              onClick={() => select(i)}
              aria-label={`Slide ${i + 1}: ${item.name}`}
              aria-pressed={active === i}
            >
              <span />
            </button>
          ))}
        </div>
        <span className="scene-count">
          {String(active + 1).padStart(2, "0")} <span>/ {String(scenes.length).padStart(2, "0")}</span>
        </span>
      </div>
      <span className="hero-stock-label">
        {scene.image === "luxury-garage"
          ? "Generated illustrative imagery"
          : scene.image === "sunset-pool"
          ? "Illustrative imagery \u00b7 Supplied image"
          : "Architectural inspiration \u00b7 Stock photography"}
      </span>
    </section>
  );
}
