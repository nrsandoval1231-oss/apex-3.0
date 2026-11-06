import { Link } from "react-router-dom";
import { Seo } from "../lib/seo";
import { articles } from "../data/articles";
import { MediaImage } from "../components/MediaImage";
import { Reveal } from "../components/Reveal";
import { CtaSection, PageHero } from "../components/CtaSection";
import { Section } from "../components/Ui";

export default function Insights() {
  const [first, ...rest] = articles;
  return (
    <>
      <Seo
        title="Insights — Pool Cost, Materials & Process Guides | Apex"
        description="Honest guides to pool costs in Lubbock, concrete vs. fiberglass trade-offs, and realistic build timelines. The answers most builders won't put in writing."
        path="/insights"
      />
      <PageHero
        eyebrow="Learning center"
        title="Ask anything. We'll publish the answer."
        lede="The best-informed clients build the best projects. These guides are the same answers we give across the consultation table."
      />
      <Section>
        <Reveal>
          <Link
            to={`/insights/${first.slug}`}
            className="group grid gap-8 rounded-lg border border-limestone bg-white p-6 shadow-card md:grid-cols-2 md:p-8"
          >
            <MediaImage src={first.hero} alt={first.heroAlt} ratio="16/10" className="rounded-md" />
            <div className="flex flex-col justify-center">
              <p className="eyebrow">{first.category} · {first.readingTime}</p>
              <h2 className="mt-3 font-display text-4xl leading-tight text-ink transition-colors group-hover:text-apex-deep md:text-5xl">
                {first.title}
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-body">{first.excerpt}</p>
              <p className="mt-6 font-semibold text-apex-deep">
                Read the guide <span aria-hidden="true">→</span>
              </p>
            </div>
          </Link>
        </Reveal>
        <div className="mt-10 grid gap-8 md:grid-cols-2">
          {rest.map((a, i) => (
            <Reveal key={a.slug} delay={i * 80}>
              <Link
                to={`/insights/${a.slug}`}
                className="group flex h-full flex-col rounded-lg border border-limestone bg-white p-6 shadow-card md:p-8"
              >
                <MediaImage src={a.hero} alt={a.heroAlt} ratio="16/8" className="rounded-md" />
                <p className="eyebrow mt-6">{a.category} · {a.readingTime}</p>
                <h2 className="mt-3 font-display text-3xl leading-tight text-ink transition-colors group-hover:text-apex-deep">
                  {a.title}
                </h2>
                <p className="mt-3 flex-1 leading-relaxed text-body">{a.excerpt}</p>
                <p className="mt-5 font-semibold text-apex-deep">
                  Read the guide <span aria-hidden="true">→</span>
                </p>
              </Link>
            </Reveal>
          ))}
        </div>
      </Section>
      <CtaSection />
    </>
  );
}
