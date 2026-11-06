import { useParams } from "react-router-dom";
import { Seo, breadcrumbLd } from "../lib/seo";
import { getApproach } from "../data/poolTypes";
import { projects } from "../data/projects";
import { Link } from "react-router-dom";
import { MediaImage } from "../components/MediaImage";
import { Reveal } from "../components/Reveal";
import { Breadcrumbs, CtaSection, PageHero } from "../components/CtaSection";
import { Eyebrow, Section, ButtonLink } from "../components/Ui";
import NotFound from "./NotFound";

const typeMap: Record<string, string | null> = {
  concrete: "Concrete",
  fiberglass: "Fiberglass",
  renovations: "Renovation",
  "outdoor-living": null,
};

export default function PoolType() {
  const { type } = useParams();
  const approach = type ? getApproach(type) : undefined;
  if (!approach) return <NotFound />;

  const filterType = typeMap[approach.slug];
  const related = filterType
    ? projects.filter((p) => p.poolType === filterType)
    : projects.filter((p) =>
        p.features.some((f) =>
          ["Outdoor kitchen", "Shade structure", "Fire features", "Pool house"].includes(f)
        )
      );

  return (
    <>
      <Seo
        title={`${approach.name} in Lubbock, TX | Apex Designer Pools`}
        description={approach.short}
        path={`/pools/${approach.slug}`}
        image={approach.hero}
        jsonLd={[
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Pools", path: "/pools" },
            { name: approach.name, path: `/pools/${approach.slug}` },
          ]),
          {
            "@context": "https://schema.org",
            "@type": "Service",
            name: `${approach.name} — Lubbock, TX`,
            provider: { "@type": "Organization", name: "Apex Designer Pools" },
            areaServed: "Lubbock, Wolfforth, Shallowater, South Plains",
            description: approach.short,
          },
        ]}
      />
      <PageHero eyebrow="Pool design" title={approach.name} lede={approach.short} image={approach.hero} />

      <Section>
        <Breadcrumbs items={[{ name: "Pools", path: "/pools" }, { name: approach.name }]} />
        <div className="grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <Eyebrow>Overview</Eyebrow>
            <p className="text-xl leading-relaxed text-ink">{approach.intro}</p>
            <div className="mt-10">
              <Eyebrow>Best suited for</Eyebrow>
              <ul className="mt-2 space-y-3">
                {approach.bestFor.map((b) => (
                  <li key={b} className="flex gap-3 text-lg text-ink">
                    <span aria-hidden="true" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-apex" />
                    {b}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="lg:col-span-5">
            <Reveal delay={100}>
              <div className="rounded-lg border border-limestone bg-white p-8 shadow-card">
                <h2 className="font-display text-3xl text-ink">Planning figures</h2>
                <dl className="mt-5 space-y-4">
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">On-site timeline</dt>
                    <dd className="mt-1 text-lg font-semibold text-ink">{approach.timeline}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Investment</dt>
                    <dd className="mt-1 text-lg font-semibold text-ink">{approach.range}</dd>
                  </div>
                </dl>
                <p className="mt-5 text-sm leading-relaxed text-body">
                  Prototype planning figures, not quotes. Your itemized proposal follows a site study.
                </p>
                <ButtonLink to="/planner" variant="primary" className="mt-6 w-full">
                  Explore your project
                </ButtonLink>
              </div>
            </Reveal>
          </div>
        </div>
      </Section>

      <Section className="bg-sand">
        <Eyebrow>The honest trade-offs</Eyebrow>
        <h2 className="mb-10 font-display text-5xl text-ink">What to know before you choose.</h2>
        <div className="grid gap-8 md:grid-cols-2">
          {approach.tradeoffs.map((t, i) => (
            <Reveal key={t.title} delay={i * 60}>
              <article className="h-full rounded-lg border border-limestone bg-white p-7">
                <h3 className="text-lg font-bold text-ink">{t.title}</h3>
                <p className="mt-2 leading-relaxed text-body">{t.text}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </Section>

      {related.length > 0 && (
        <Section>
          <Eyebrow>See it built</Eyebrow>
          <h2 className="mb-10 font-display text-5xl text-ink">Related projects.</h2>
          <div className="grid gap-8 md:grid-cols-3">
            {related.slice(0, 3).map((p, i) => (
              <Reveal key={p.slug} delay={i * 70}>
                <Link to={`/projects/${p.slug}`} className="group block">
                  <MediaImage src={p.hero} alt={p.heroAlt} ratio="16/11" className="rounded-md" />
                  <h3 className="mt-4 font-display text-2xl text-ink transition-colors group-hover:text-apex-deep">
                    {p.title}
                  </h3>
                  <p className="mt-1 text-sm text-body">
                    {p.location} · {p.poolType}
                  </p>
                </Link>
              </Reveal>
            ))}
          </div>
        </Section>
      )}

      <CtaSection />
    </>
  );
}
