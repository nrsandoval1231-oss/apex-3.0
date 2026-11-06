import { Link, useParams } from "react-router-dom";
import { Seo, breadcrumbLd, localBusinessLd } from "../lib/seo";
import { getLocation } from "../data/locations";
import { projects } from "../data/projects";
import { Reveal } from "../components/Reveal";
import { MediaImage } from "../components/MediaImage";
import { Accordion, ButtonLink, Eyebrow, Section } from "../components/Ui";
import { CtaSection, PageHero } from "../components/CtaSection";
import NotFound from "./NotFound";

export default function ServiceArea() {
  const { location } = useParams();
  const loc = location ? getLocation(location) : undefined;
  if (!loc) return <NotFound />;

  const local = projects.filter((p) => p.locationSlug === loc.slug);

  return (
    <>
      <Seo
        title={`${loc.title} | Apex Designer Pools`}
        description={loc.intro}
        path={`/service-areas/${loc.slug}`}
        image={local[0]?.hero ?? "/media/hero-dusk.jpg"}
        jsonLd={[
          localBusinessLd,
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Service areas", path: "/about" },
            { name: loc.name, path: `/service-areas/${loc.slug}` },
          ]),
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: loc.faqs.map((f) => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          },
        ]}
      />
      <PageHero
        eyebrow={`Service area — ${loc.name}, Texas`}
        title={loc.title}
        lede={loc.intro}
        image={local[0]?.hero}
      />

      <Section>
        <div className="grid gap-12 lg:grid-cols-12">
          <Reveal className="lg:col-span-5">
            <Eyebrow>Local context</Eyebrow>
            <h2 className="font-display text-4xl leading-tight text-ink">
              What building in {loc.name} means for design.
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-body">{loc.character}</p>
            <div className="mt-8">
              <ButtonLink to="/planner" variant="primary">
                Start planning your {loc.name} project
              </ButtonLink>
            </div>
          </Reveal>
          <div className="lg:col-span-7">
            <ul className="grid gap-5 sm:grid-cols-2">
              {loc.considerations.map((c, i) => (
                <Reveal as="li" key={c.title} delay={i * 60}>
                  <article className="h-full rounded-lg border border-limestone bg-white p-6 shadow-card">
                    <h3 className="font-bold text-ink">{c.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-body">{c.text}</p>
                  </article>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      {local.length > 0 && (
        <Section className="bg-sand">
          <Eyebrow>Built nearby</Eyebrow>
          <h2 className="mb-4 font-display text-5xl text-ink">{loc.name} projects.</h2>
          <p className="mb-10 max-w-2xl text-body">{loc.projectsNote}</p>
          <div className="grid gap-8 md:grid-cols-2">
            {local.map((p, i) => (
              <Reveal key={p.slug} delay={i * 70}>
                <Link
                  to={`/projects/${p.slug}`}
                  className="group block overflow-hidden rounded-lg border border-limestone bg-white shadow-card transition-shadow hover:shadow-soft"
                >
                  <MediaImage src={p.hero} alt={p.heroAlt} ratio="16/9" />
                  <div className="p-6">
                    <h3 className="font-display text-2xl text-ink group-hover:text-apex-deep transition-colors">
                      {p.title}
                    </h3>
                    <p className="mt-1 text-sm text-body">
                      {p.poolType} · {p.investment}
                    </p>
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
        </Section>
      )}

      <Section>
        <Eyebrow>Local questions</Eyebrow>
        <h2 className="mb-10 font-display text-5xl text-ink">Asked in {loc.name}.</h2>
        <div className="mx-auto max-w-3xl">
          <Accordion items={loc.faqs} />
        </div>
      </Section>

      <CtaSection
        title={`Let's walk your ${loc.name} property.`}
        lede="Every good project starts with a site study. We'll come to you, look at sun, wind, access, and drainage, and tell you what's honestly possible."
      />
    </>
  );
}
