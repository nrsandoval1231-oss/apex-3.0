import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Seo, breadcrumbLd } from "../lib/seo";
import { projects, poolTypes, styles, yardSizes, bands, allFeatures } from "../data/projects";
import { locations } from "../data/locations";
import { MediaImage } from "../components/MediaImage";
import { Reveal } from "../components/Reveal";
import { CtaSection, PageHero } from "../components/CtaSection";

const selectCls =
  "field !w-auto min-w-40 cursor-pointer text-sm font-medium";

export default function Projects() {
  const [type, setType] = useState("");
  const [style, setStyle] = useState("");
  const [yard, setYard] = useState("");
  const [band, setBand] = useState("");
  const [feature, setFeature] = useState("");
  const [location, setLocation] = useState("");

  const filtered = useMemo(
    () =>
      projects.filter(
        (p) =>
          (!type || p.poolType === type) &&
          (!style || p.style === style) &&
          (!yard || p.yardSize === yard) &&
          (!band || p.band === band) &&
          (!feature || p.features.includes(feature)) &&
          (!location || p.locationSlug === location)
      ),
    [type, style, yard, band, feature, location]
  );

  const activeFilters = [type, style, yard, band, feature, location].filter(Boolean).length;

  return (
    <>
      <Seo
        title="Project Portfolio — Apex Designer Pools, Lubbock TX"
        description="Filterable portfolio of custom pools and outdoor living environments across Lubbock, Wolfforth, and Shallowater — with design briefs, materials, and prototype investment ranges."
        path="/projects"
        jsonLd={breadcrumbLd([
          { name: "Home", path: "/" },
          { name: "Projects", path: "/projects" },
        ])}
      />
      <PageHero
        eyebrow="Portfolio"
        title="Every project is a specific answer."
        lede="Filter by pool type, style, yard size, investment, features, or location. Every card opens a complete case study — not just a photo."
        image="/media/projects/caprock-hero.jpg"
      />

      <section className="bg-canvas">
        <div className="mx-auto max-w-7xl px-5 sm:px-8 py-14 md:py-20">
          <form
            aria-label="Filter projects"
            className="mb-4 flex flex-wrap items-end gap-4"
            onSubmit={(e) => e.preventDefault()}
          >
            {[
              { label: "Pool type", value: type, set: setType, options: poolTypes },
              { label: "Style", set: setStyle, value: style, options: styles },
              { label: "Yard size", value: yard, set: setYard, options: yardSizes },
              { label: "Investment", value: band, set: setBand, options: bands },
              { label: "Feature", value: feature, set: setFeature, options: allFeatures },
              { label: "Location", value: location, set: setLocation, options: locations.map((l) => l.name) },
            ].map((f) => (
              <div key={f.label}>
                <label htmlFor={`f-${f.label}`} className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-body">
                  {f.label}
                </label>
                <select
                  id={`f-${f.label}`}
                  className={selectCls}
                  value={f.value}
                  onChange={(e) => f.set(e.target.value)}
                >
                  <option value="">All</option>
                  {f.options.map((o) => {
                    const v =
                      f.label === "Location" ? locations.find((l) => l.name === o)?.slug ?? o : o;
                    return (
                      <option key={o} value={v}>
                        {o}
                      </option>
                    );
                  })}
                </select>
              </div>
            ))}
            {activeFilters > 0 && (
              <button
                type="button"
                onClick={() => {
                  setType(""); setStyle(""); setYard(""); setBand(""); setFeature(""); setLocation("");
                }}
                className="rounded-[4px] border border-ink/25 px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
              >
                Clear filters ({activeFilters})
              </button>
            )}
          </form>

          <p role="status" className="mb-10 text-sm text-body">
            Showing {filtered.length} of {projects.length} projects
          </p>

          {filtered.length === 0 ? (
            <div className="rounded-lg border border-limestone bg-white p-12 text-center">
              <p className="font-display text-3xl text-ink">No projects match that combination.</p>
              <p className="mt-3 text-body">
                Our prototype portfolio is a curated sample — try removing a filter, or{" "}
                <Link to="/contact" className="link-underline font-semibold text-apex-deep">
                  ask us directly
                </Link>{" "}
                about similar work.
              </p>
            </div>
          ) : (
            <div className="grid gap-10 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((p, i) => (
                <Reveal key={p.slug} delay={(i % 3) * 70}>
                  <Link
                    to={`/projects/${p.slug}`}
                    className="group flex h-full flex-col overflow-hidden rounded-lg border border-limestone bg-white shadow-card transition-shadow hover:shadow-soft"
                  >
                    <MediaImage src={p.hero} alt={p.heroAlt} ratio="16/11" />
                    <div className="flex flex-1 flex-col p-6">
                      <p className="eyebrow !text-[0.68rem] mb-2">
                        {p.location} · {p.poolType} · {p.band}
                      </p>
                      <h2 className="font-display text-2xl leading-tight text-ink transition-colors group-hover:text-apex-deep">
                        {p.title}
                      </h2>
                      <p className="mt-2 flex-1 text-sm leading-relaxed text-body line-clamp-3">
                        {p.excerpt}
                      </p>
                      <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Key features">
                        {p.features.slice(0, 3).map((f) => (
                          <li
                            key={f}
                            className="rounded-full bg-sand px-2.5 py-1 text-xs font-semibold text-body"
                          >
                            {f}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-4 text-sm font-semibold text-apex-deep">
                        Read the case study <span aria-hidden="true">→</span>
                      </p>
                    </div>
                  </Link>
                </Reveal>
              ))}
            </div>
          )}
        </div>
      </section>
      <CtaSection
        title="Your project could be the next case study."
        lede="Bring us the site, the wish list, and the honest budget. We'll bring the drawing."
      />
    </>
  );
}
