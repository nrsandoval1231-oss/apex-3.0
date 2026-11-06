import { Link } from "react-router-dom";
import { Seo, localBusinessLd } from "../lib/seo";
import { site, cta } from "../data/site";
import { projects } from "../data/projects";
import { articles } from "../data/articles";
import { testimonials, processSteps, craftsmanship, regionalNote } from "../data/company";
import { investmentTiers, pricingDisclaimer } from "../data/pricing";
import { Reveal } from "../components/Reveal";
import { MediaImage } from "../components/MediaImage";
import { PlanToReality } from "../components/PlanToReality";
import { CtaSection } from "../components/CtaSection";
import { ButtonLink, Eyebrow, Section, SectionHeader, Stat } from "../components/Ui";

export default function Home() {
  const featured = projects.slice(0, 4);
  const processSummaries: Record<string, string> = {
    "Discovery consultation": "Talk through how you want to live outside, your budget, and whether Apex is the right fit.",
    "Site study": "We assess sun, wind, drainage, access, utilities, easements, and trees before design begins.",
    "Concept & 3D design": "Review clear plans and 3D renderings, then refine the design together before construction.",
    "Detailed proposal": "Get an itemized proposal covering materials, features, excavation, drainage, and restoration.",
    "Permits & preparation": "We handle permits, HOA packages, materials, and scheduling, then share a written calendar.",
    "Construction": "A dedicated project manager coordinates the build, weekly photo updates, and daily cleanup.",
    "Orientation & ongoing care": "We commission systems, balance the water, and walk you through equipment and warranty support.",
  };
  const craftSummaries: Record<string, string> = {
    "Structural engineering": "Steel and shell thickness planned for each site and South Plains soil conditions.",
    "Hydraulics & circulation": "Pool-sized variable-speed equipment and circulation designed for quiet operation and windblown dust.",
    Drainage: "Grades, swales, and deck slopes direct stormwater away from your home and pool.",
    "Waterproofing & finish": "Careful cure times, durable aggregate finishes, and lasting waterline tile.",
    "Material selection": "Stone, pavers, and finishes selected for heat, UV, freeze-thaw, and West Texas sun.",
    "Equipment access": "Equipment stays accessible for service, winterizing, and replacement.",
    Lighting: "Warm, dimmable lighting designed for how the outdoor room feels after sunset.",
    "Shade & comfort planning": "Sun-path studies guide shade and orientation for hot afternoons and cooler evenings.",
    "Site management": "One project manager, weekly photo updates, and a clean site at each day's end.",
  };
  return (
    <>
      <Seo
        title="Apex Designer Pools — Custom Pools & Outdoor Living in Lubbock, Texas"
        description="Architecturally designed pools and outdoor living spaces, created around your home and built without surprises. Serving Lubbock, Wolfforth, Shallowater, and the South Plains."
        path="/"
        image="/media/hero-dusk.jpg"
        jsonLd={localBusinessLd}
      />

      {/* A. CINEMATIC HERO */}
      <section className="on-dark relative flex min-h-[86svh] items-end overflow-hidden bg-ink-deep text-white">
        <div className="absolute inset-0" aria-hidden="true">
          <img
            src="/media/hero-dusk.jpg"
            alt=""
            fetchPriority="high"
            decoding="async"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-deep via-ink-deep/35 to-ink-deep/10" />
        </div>
        <div className="relative mx-auto w-full max-w-7xl px-5 pb-10 pt-8 sm:px-8 sm:pb-20 sm:pt-40">
          <div>
            <p className="eyebrow !text-mint mb-4 sm:mb-5">
              Custom pools and outdoor living across the South Plains
            </p>
            <h1 className="max-w-4xl font-display text-[3.25rem] leading-[0.92] sm:text-8xl lg:text-[7.5rem]">
              Your backyard has more potential than you think.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-white/80 sm:mt-6 sm:text-lg md:text-xl">
              Custom pools and outdoor rooms, designed around your home and built with a clear plan.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:mt-9 sm:flex-row sm:items-center">
              <ButtonLink to={cta.primary.to} variant="primary">
                {cta.primary.label}
              </ButtonLink>
              <ButtonLink to={cta.explore.to} variant="outlineLight">
                {cta.explore.label}
              </ButtonLink>
            </div>
          </div>
        </div>
      </section>

      {/* B. PROOF STRIP */}
      <section className="on-dark border-t border-white/10 bg-ink text-white">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-6 gap-y-8 px-5 py-10 sm:px-8 md:grid-cols-5">
          {site.proof.map((p) => (
            <Stat key={p.label} value={p.value} label={p.label} />
          ))}
        </div>
      </section>

      {/* C. FEATURED PROJECTS */}
      <Section>
        <SectionHeader
          eyebrow="Selected work"
          title="Outdoor environments, not just pools."
          lede="Each project starts with a family, a site, and the details that make it theirs."
        />
        <div className="grid gap-10 md:grid-cols-2">
          {featured.map((p, i) => (
            <Reveal key={p.slug} delay={i * 80} className={i % 2 === 1 ? "md:mt-16" : ""}>
              <Link to={`/projects/${p.slug}`} className="group block">
                <MediaImage
                  src={p.hero}
                  alt={p.heroAlt}
                  ratio="4/3"
                  className="rounded-md shadow-card"
                />
                <div className="mt-5 flex items-start justify-between gap-4">
                  <div>
                    <p className="eyebrow mb-1.5 !text-[0.7rem]">
                      {p.location} · {p.poolType}
                    </p>
                    <h3 className="font-display text-3xl leading-none text-ink transition-colors group-hover:text-apex-deep md:text-4xl">
                      {p.title}
                    </h3>
                    <p className="mt-2 max-w-md leading-relaxed text-body line-clamp-2">{p.excerpt}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-2xl text-apex-deep transition-transform duration-300 group-hover:translate-x-1"
                  >
                    →
                  </span>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
        <div className="mt-14 text-center">
          <ButtonLink to="/projects" variant="outline">
            View the complete portfolio
          </ButtonLink>
        </div>
      </Section>

      {/* D. PLAN-TO-REALITY SIGNATURE */}
      <Section dark caustic>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          <Reveal className="lg:col-span-5">
            <Eyebrow>Design accountability</Eyebrow>
            <h2 className="font-display text-5xl leading-[0.96] sm:text-6xl lg:text-7xl">
              Your backyard, before it exists.
            </h2>
            <p className="mt-6 text-lg leading-relaxed text-white/75">
              We measure, draw, and render your backyard before construction. The same team carries
              that plan through to the finished space.
            </p>
            <ol className="mt-8 space-y-4">
              {["Architectural sketch", "Plan & 3D concept", "Construction detail", "Finished space"].map(
                (s, i) => (
                  <li key={s} className="flex items-baseline gap-4 border-b border-white/10 pb-4">
                    <span className="font-display text-2xl text-apex">{`0${i + 1}`}</span>
                    <span className="text-lg text-white/85">{s}</span>
                  </li>
                )
              )}
            </ol>
            <div className="mt-8">
              <ButtonLink to="/process" variant="outlineLight">
                See how we work
              </ButtonLink>
            </div>
          </Reveal>
          <Reveal className="lg:col-span-7" delay={120}>
            <PlanToReality
              image="/media/projects/caprock-hero.jpg"
              imageAlt="Finished infinity-edge pool at sunset"
              plan="/media/plan-concept.jpg"
              planAlt="Architectural concept plan of the same pool environment"
            />
            <p className="mt-4 text-sm text-white/50">
              Scroll to move between the built space and its plan. Caprock Horizon, Wolfforth.
            </p>
          </Reveal>
        </div>
      </Section>

      {/* E. PLANNER INTRO */}
      <Section>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          <Reveal className="lg:col-span-6">
            <MediaImage
              src="/media/planner-preview.jpg"
              alt="Tablet showing the Apex backyard planner beside material samples and a concept sketch"
              ratio="4/3"
              className="rounded-md shadow-soft"
            />
          </Reveal>
          <Reveal className="lg:col-span-6" delay={100}>
            <Eyebrow>Design Your Backyard</Eyebrow>
            <h2 className="font-display text-5xl leading-[0.96] sm:text-6xl">
              Explore the possibilities. Understand the investment.
            </h2>
            <p className="mt-6 text-lg leading-relaxed text-body">
              Choose a style, size, features, and budget. In about three minutes, the planner creates
              a concept summary to bring to your consultation.
            </p>
            <ul className="mt-7 space-y-3 text-ink">
              {[
                "A recommended design direction for your yard",
                "A realistic prototype investment range",
                "A concept card to save, share, or bring to us",
              ].map((t) => (
                <li key={t} className="flex gap-3">
                  <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-apex" />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-9">
              <ButtonLink to="/planner" variant="dark">
                Open the planner
              </ButtonLink>
            </div>
          </Reveal>
        </div>
      </Section>

      {/* F. INVESTMENT TRANSPARENCY */}
      <Section className="bg-sand">
        <SectionHeader
          eyebrow="Investment transparency"
          title="Honest numbers, before the first meeting."
          lede="Start with prototype planning ranges, then refine the scope together after a site visit."
        />
        <div className="grid gap-8 lg:grid-cols-3">
          {investmentTiers.map((t, i) => (
            <Reveal key={t.name} delay={i * 90}>
              <article className="flex h-full flex-col rounded-lg border border-limestone bg-white p-8 shadow-card">
                <h3 className="font-display text-3xl leading-none text-ink">{t.name}</h3>
                <p className="mt-3 font-display text-4xl text-apex-deep">{t.range}</p>
                <p className="mt-4 leading-relaxed text-body flex-1">{t.description}</p>
                <Link
                  to="/pricing"
                  className="link-underline mt-6 inline-flex font-semibold text-apex-deep"
                >
                  See what's included
                </Link>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="mx-auto mt-10 max-w-3xl text-center text-sm leading-relaxed text-body">
          {pricingDisclaimer}
        </p>
        <div className="mt-8 text-center">
          <ButtonLink to="/pricing" variant="outline">
            Explore pricing in depth
          </ButtonLink>
        </div>
      </Section>

      {/* G. PROCESS */}
      <Section dark>
        <SectionHeader
          eyebrow="The Apex process"
          title="Seven steps. Zero surprises."
          lede="Know the next step, who's responsible, and what it costs—from first conversation to first swim."
        />
        <ol className="grid gap-x-10 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
          {processSteps.map((s, i) => (
            <Reveal as="li" key={s.n} delay={i * 60}>
              <p className="font-display text-5xl text-apex/90">{String(s.n).padStart(2, "0")}</p>
              <h3 className="mt-3 text-xl font-bold text-white">{s.title}</h3>
              <p className="mt-1 text-sm font-semibold uppercase tracking-wider text-mint/80">
                {s.duration}
              </p>
              <p className="mt-3 leading-relaxed text-white/70">{processSummaries[s.title] ?? s.text}</p>
            </Reveal>
          ))}
        </ol>
        <div className="mt-14">
          <ButtonLink to="/process" variant="outlineLight">
            Walk through the full process
          </ButtonLink>
        </div>
      </Section>

      {/* H. CRAFTSMANSHIP */}
      <Section>
        <SectionHeader
          eyebrow="Craftsmanship"
          title="Quality you can see. Quality you can't."
          lede="Finishes make the first impression. Engineering helps them last."
        />
        <div className="grid gap-x-12 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {craftsmanship.map((c, i) => (
            <Reveal key={c.title} delay={i * 50}>
              <h3 className="flex items-center gap-3 font-bold text-ink">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${c.visible ? "bg-apex" : "bg-mint"}`}
                />
                {c.title}
              </h3>
              <p className="mt-2 pl-5 leading-relaxed text-body">{craftSummaries[c.title] ?? c.text}</p>
            </Reveal>
          ))}
        </div>
        <Reveal className="mt-14">
          <aside className="rounded-lg border-l-4 border-apex bg-sand p-8">
            <h3 className="font-display text-2xl text-ink">{regionalNote.title}</h3>
            <p className="mt-3 leading-relaxed text-body">
              Sun, southwest wind, dust, sudden storms, and winter freezes shape outdoor living on
              the South Plains. We study each site to plan for shade, shelter, circulation, and
              drainage. These are design considerations, not guarantees.
            </p>
          </aside>
        </Reveal>
      </Section>

      {/* I. HOMEOWNER STORIES (prototype) */}
      <Section className="bg-sand">
        <SectionHeader
          eyebrow="Homeowner stories"
          title="What the process felt like."
          lede="Prototype testimonial content — replace with verified reviews before launch."
        />
        <div className="grid gap-8 md:grid-cols-2">
          {testimonials.slice(0, 2).map((t, i) => (
            <Reveal key={i} delay={i * 90}>
              <figure className="flex h-full flex-col rounded-lg border border-limestone bg-white p-8 shadow-card">
                <blockquote className="flex-1 text-xl leading-relaxed text-ink">
                  "{t.quote}"
                </blockquote>
                <figcaption className="mt-6 border-t border-limestone pt-4">
                  <p className="font-semibold text-ink">{t.name}</p>
                  <p className="text-sm text-body">
                    {t.projectSlug ? (
                      <Link
                        to={`/projects/${t.projectSlug}`}
                        className="link-underline text-apex-deep"
                      >
                        {t.context}
                      </Link>
                    ) : (
                      t.context
                    )}{" "}
                    · Prototype quote
                  </p>
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
      </Section>

      {/* J. TEAM & ACCOUNTABILITY */}
      <Section dark>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          <Reveal className="lg:col-span-5">
            <Eyebrow>Who is responsible</Eyebrow>
            <h2 className="font-display text-5xl leading-[0.96] sm:text-6xl">
              One team. Named accountability.
            </h2>
            <p className="mt-6 text-lg leading-relaxed text-white/75">
              Owner Travis Bouffard—a retired firefighter—leads one team across design, construction,
              project management, and aftercare.
            </p>
            <p className="mt-4 leading-relaxed text-white/70">
              You know who to call. Warranty work takes priority, with a 48-hour response commitment.
            </p>
            <div className="mt-8">
              <ButtonLink to="/about" variant="outlineLight">
                Meet the team
              </ButtonLink>
            </div>
          </Reveal>
          <div className="lg:col-span-7">
            <ul className="grid gap-4 sm:grid-cols-2">
              {[
                ["Design leadership", "Concepts, 3D renderings, and the drawing that becomes your yard."],
                ["Project management", "One point of contact. Weekly photo updates. A calendar you can trust."],
                ["Construction leadership", "Crews led by people whose names you'll know, on a site kept clean daily."],
                ["Service & aftercare", "Orientation, seasonal care, and a 7-year warranty we actually answer for."],
              ].map(([t, d], i) => (
                <Reveal as="li" key={t} delay={i * 70} className="rounded-lg border border-white/12 bg-white/[0.04] p-6">
                  <h3 className="font-bold text-mint">{t}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/70">{d}</p>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      {/* K. LEARNING CENTER */}
      <Section>
        <SectionHeader
          eyebrow="Learning center"
          title="Straight answers, before you call anyone."
          lede="Explore local guides to pool costs, materials, and the building process."
        />
        <div className="grid gap-8 md:grid-cols-3">
          {articles.map((a, i) => (
            <Reveal key={a.slug} delay={i * 80}>
              <Link to={`/insights/${a.slug}`} className="group block h-full">
                <MediaImage src={a.hero} alt={a.heroAlt} ratio="16/10" className="rounded-md" />
                <p className="eyebrow mt-5 !text-[0.7rem]">{a.category}</p>
                <h3 className="mt-2 font-display text-2xl leading-tight text-ink transition-colors group-hover:text-apex-deep">
                  {a.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-body line-clamp-2">{a.excerpt}</p>
              </Link>
            </Reveal>
          ))}
        </div>
        <div className="mt-12 text-center">
          <ButtonLink to="/insights" variant="outline">
            Browse all insights
          </ButtonLink>
        </div>
      </Section>

      {/* L. FINAL CONSULTATION CLOSE */}
      <CtaSection />
    </>
  );
}
