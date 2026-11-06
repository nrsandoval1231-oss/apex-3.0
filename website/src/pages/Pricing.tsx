import { Seo } from "../lib/seo";
import { investmentTiers, costFactors, financing, pricingFaqs, pricingDisclaimer } from "../data/pricing";
import { MediaImage } from "../components/MediaImage";
import { Reveal } from "../components/Reveal";
import { Accordion, ButtonLink, Eyebrow, Section, SectionHeader } from "../components/Ui";
import { CtaSection, PageHero } from "../components/CtaSection";

export default function Pricing() {
  return (
    <>
      <Seo
        title="Pool Pricing & Investment Ranges — Lubbock, TX | Apex"
        description="Honest planning ranges for custom pools and outdoor living in Lubbock: what moves the number, example scopes, and how financing works."
        path="/pricing"
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: pricingFaqs.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        }}
      />
      <PageHero
        eyebrow="Investment"
        title="What a custom pool actually costs."
        lede="Planning ranges you can budget against, the variables that move them, and example scopes at three levels. No 'call for pricing' games."
      />

      <Section>
        <SectionHeader
          eyebrow="Example scopes"
          title="Three honest tiers."
          lede="Every project is site-specific, but these scopes describe how real budgets assemble."
        />
        <div className="space-y-16">
          {investmentTiers.map((t, i) => (
            <Reveal key={t.name}>
              <article
                className={`grid items-center gap-10 lg:grid-cols-2 ${
                  i % 2 === 1 ? "lg:[&>*:first-child]:order-2" : ""
                }`}
              >
                <MediaImage src={t.image} alt={t.imageAlt} ratio="16/10" className="rounded-lg shadow-card" />
                <div>
                  <p className="eyebrow">{`Tier ${i + 1}`}</p>
                  <h3 className="mt-2 font-display text-4xl text-ink md:text-5xl">{t.name}</h3>
                  <p className="mt-3 font-display text-3xl text-apex-deep md:text-4xl">{t.range}</p>
                  <p className="mt-1 text-sm font-medium text-body">{t.monthlyHint}</p>
                  <p className="mt-5 text-lg leading-relaxed text-body">{t.description}</p>
                  <ul className="mt-6 space-y-2.5">
                    {t.includes.map((inc) => (
                      <li key={inc} className="flex gap-3 text-ink">
                        <span aria-hidden="true" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-apex" />
                        {inc}
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="mx-auto mt-14 max-w-3xl text-center text-sm leading-relaxed text-body">
          {pricingDisclaimer}
        </p>
      </Section>

      <Section className="bg-sand">
        <SectionHeader
          eyebrow="Cost factors"
          title="What moves the number."
          lede="These are the variables we assess at the site study — and the reason two quotes for 'the same pool' can differ by $40,000."
        />
        <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {costFactors.map((f, i) => (
            <Reveal key={f.title} delay={i * 40}>
              <h3 className="border-t-2 border-apex pt-4 font-bold text-ink">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-body">{f.text}</p>
            </Reveal>
          ))}
        </div>
      </Section>

      <Section>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <Reveal className="lg:col-span-6">
            <Eyebrow>Financing</Eyebrow>
            <h2 className="font-display text-5xl leading-[0.96]">{financing.headline}</h2>
            <p className="mt-6 text-lg leading-relaxed text-body">{financing.text}</p>
            <p className="mt-4 font-semibold text-ink">{financing.note}</p>
          </Reveal>
          <Reveal className="lg:col-span-6" delay={100}>
            <div className="rounded-lg border border-limestone bg-sand p-8">
              <h3 className="font-display text-2xl text-ink">Common financing paths</h3>
              <ul className="mt-5 space-y-4 text-body">
                <li>
                  <strong className="text-ink">Home-equity loan or HELOC</strong> — often the lowest
                  rates; uses your home's equity as collateral.
                </li>
                <li>
                  <strong className="text-ink">Cash-out refinance</strong> — can make sense when rates
                  and equity align.
                </li>
                <li>
                  <strong className="text-ink">Specialty home-improvement lenders</strong> — unsecured
                  pool and outdoor-living loans with fast approvals.
                </li>
                <li>
                  <strong className="text-ink">Phased construction</strong> — master-plan now, build in
                  stages as budget allows.
                </li>
              </ul>
              <p className="mt-5 text-xs leading-relaxed text-body">
                Apex is not a lender and does not make lending decisions or rate claims.
              </p>
            </div>
          </Reveal>
        </div>
      </Section>

      <Section className="bg-sand">
        <SectionHeader eyebrow="Common questions" title="Pricing, answered plainly." />
        <div className="mx-auto max-w-3xl">
          <Accordion items={pricingFaqs} />
        </div>
        <div className="mt-12 text-center">
          <ButtonLink to="/planner" variant="primary">
            Get your planning range with the planner
          </ButtonLink>
        </div>
      </Section>

      <CtaSection />
    </>
  );
}
