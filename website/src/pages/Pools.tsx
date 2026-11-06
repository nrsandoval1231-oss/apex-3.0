import { Link } from "react-router-dom";
import { Seo } from "../lib/seo";
import { poolApproaches } from "../data/poolTypes";
import { MediaImage } from "../components/MediaImage";
import { Reveal } from "../components/Reveal";
import { CtaSection, PageHero } from "../components/CtaSection";
import { Section } from "../components/Ui";

export default function Pools() {
  return (
    <>
      <Seo
        title="Pool Design Approaches — Concrete, Fiberglass, Renovations | Apex"
        description="Concrete, fiberglass, renovations, and complete outdoor living — an honest guide to choosing the right approach for your yard, budget, and calendar."
        path="/pools"
      />
      <PageHero
        eyebrow="Pool design"
        title="Four approaches. One honest conversation."
        lede="We build concrete and fiberglass, renovate what deserves saving, and design the outdoor environments around all of it. Here's how to think about which is right for you."
        image="/media/pools/concrete-hero.jpg"
      />
      <Section>
        <div className="grid gap-10 md:grid-cols-2">
          {poolApproaches.map((a, i) => (
            <Reveal key={a.slug} delay={i * 70}>
              <Link
                to={`/pools/${a.slug}`}
                className="group flex h-full flex-col overflow-hidden rounded-lg border border-limestone bg-white shadow-card transition-shadow hover:shadow-soft"
              >
                <MediaImage src={a.hero} alt={a.heroAlt} ratio="16/9" />
                <div className="flex flex-1 flex-col p-8">
                  <h2 className="font-display text-3xl text-ink transition-colors group-hover:text-apex-deep">
                    {a.name}
                  </h2>
                  <p className="mt-3 flex-1 leading-relaxed text-body">{a.short}</p>
                  <div className="mt-5 flex items-center justify-between text-sm">
                    <span className="font-semibold text-body">{a.timeline}</span>
                    <span className="font-semibold text-apex-deep">
                      Explore <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
        <Reveal className="mt-14">
          <aside className="rounded-lg border-l-4 border-apex bg-sand p-8">
            <h2 className="font-display text-2xl text-ink">Not sure which direction fits?</h2>
            <p className="mt-3 max-w-3xl leading-relaxed text-body">
              That's what the consultation is for. We'll look at your site, your wish list, and your
              budget — and tell you plainly which approach serves you, even when the honest answer is
              the less expensive one.
            </p>
          </aside>
        </Reveal>
      </Section>
      <CtaSection />
    </>
  );
}
