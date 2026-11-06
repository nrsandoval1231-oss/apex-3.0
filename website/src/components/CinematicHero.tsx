import { Link } from "react-router-dom";
import "./CinematicHero.css";

export function CinematicHero() {
  return (
    <section className="cinematic-hero" aria-labelledby="cinematic-hero-title">
      <div className="cinematic-hero__stage">
      <div className="cinematic-hero__visual" aria-hidden="true">
        <img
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
      <a className="cinematic-hero__scroll" href="#outdoor-story">
        <span>Scroll to explore</span><span aria-hidden="true">↓</span>
      </a>
      <p className="cinematic-hero__disclosure">Concept imagery · A vision for your backyard.</p>
      <div className="cinematic-hero__edge" aria-hidden="true" />
      </div>
    </section>
  );
}
