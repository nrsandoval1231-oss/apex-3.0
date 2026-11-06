import { Seo } from "../lib/seo";
import { team, regionalNote } from "../data/company";
import { locations } from "../data/locations";
import { site } from "../data/site";
import { LionMark } from "../components/Logo";
import { Reveal } from "../components/Reveal";
import { MediaImage } from "../components/MediaImage";
import { CtaSection, PageHero } from "../components/CtaSection";
import { Eyebrow, Section, SectionHeader } from "../components/Ui";
import { Link } from "react-router-dom";

export default function About() {
  return (
    <>
      <Seo
        title="About Apex Designer Pools — Lubbock, Texas"
        description="Design-led pool building led by owner Travis Bouffard — one accountable team for design, construction, and aftercare across Lubbock and the South Plains."
        path="/about"
      />
      <PageHero
        eyebrow="About Apex"
        title="Built like a crew. Run like a promise."
        lede="Apex Designer Pools is the design-and-build pool division of Apex — the Lubbock company behind 'Anything Construction. Apex Gets It Done.'"
      />

      <Section>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
          <Reveal className="lg:col-span-6">
            <Eyebrow>The story</Eyebrow>
            <h2 className="font-display text-5xl leading-[0.96]">From fire crews to pool crews.</h2>
            <div className="mt-6 space-y-5 text-lg leading-relaxed text-body">
              <p>
                Travis Bouffard spent a career in the fire service, where the job is simple to say
                and hard to do: show up fast, tell the truth, and leave things better than you found
                them. When he founded Apex, he brought the same operating system to construction.
              </p>
              <p>
                The pool division grew out of a simple observation: homeowners weren't being let
                down by bad intentions — they were being let down by vague pricing, missing
                process, and builders who disappeared after the final check. So Apex Designer Pools
                runs on itemized proposals, weekly photo updates, named accountability, and a
                warranty commitment we put in writing: 7 years on pools, with warranty work
                prioritized over new projects and a 48-hour response promise.
              </p>
              <p>
                We're design-led because design is where budgets are protected and surprises are
                prevented. Your backyard, before it exists — then built exactly as drawn.
              </p>
            </div>
          </Reveal>
          <Reveal className="lg:col-span-6" delay={100}>
            <div className="rounded-lg bg-ink p-10 text-white">
              <LionMark className="h-16 w-16" stroke="#65bc7b" />
              <blockquote className="mt-6 text-2xl leading-relaxed">
                "Your satisfaction is everything to us. We prioritize warranty work over new
                projects, and we show up within 48 hours when something needs attention."
              </blockquote>
              <p className="mt-6 font-display text-xl text-mint">Travis Bouffard</p>
              <p className="text-sm text-white/60">Owner & CEO, Apex</p>
            </div>
          </Reveal>
        </div>
      </Section>

      <Section className="bg-sand">
        <SectionHeader
          eyebrow="Values"
          title="What 'gets it done' means here."
        />
        <div className="grid gap-8 md:grid-cols-3">
          {[
            {
              t: "Transparency",
              d: "Itemized proposals, published planning ranges, and honest answers about trade-offs — including when the right answer is smaller or cheaper.",
            },
            {
              t: "Accountability",
              d: "One team from first sketch to aftercare. One named project manager. No handoffs into a void, no 'that's not my department.'",
            },
            {
              t: "Craft",
              d: "Engineered structure, disciplined hydraulics, and finishes chosen for West Texas conditions. The invisible parts get the most attention.",
            },
          ].map((v, i) => (
            <Reveal key={v.t} delay={i * 80}>
              <article className="h-full rounded-lg border border-limestone bg-white p-8 shadow-card">
                <h3 className="font-display text-3xl text-ink">{v.t}</h3>
                <p className="mt-3 leading-relaxed text-body">{v.d}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </Section>

      <Section dark>
        <SectionHeader
          eyebrow="The team"
          title="The people responsible for your yard."
          lede="Prototype team profiles — replace with real headshots and bios before launch."
        />
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {team.map((m, i) => (
            <Reveal as="li" key={m.role} delay={i * 60}>
              <article className="h-full rounded-lg border border-white/12 bg-white/[0.04] p-7">
                <div className="grid h-16 w-16 place-items-center rounded-full bg-apex/15">
                  <LionMark className="h-8 w-8" stroke="#65bc7b" />
                </div>
                <h3 className="mt-5 text-xl font-bold text-white">{m.name}</h3>
                <p className="text-sm font-semibold uppercase tracking-wider text-mint">{m.role}</p>
                <p className="mt-3 text-sm leading-relaxed text-white/70">{m.bio}</p>
              </article>
            </Reveal>
          ))}
        </ul>
      </Section>

      <Section>
        <SectionHeader
          eyebrow="Where we work"
          title="Lubbock and the South Plains."
          lede={regionalNote.text}
        />
        <div className="grid gap-6 md:grid-cols-3">
          {locations.map((l, i) => (
            <Reveal key={l.slug} delay={i * 70}>
              <Link
                to={`/service-areas/${l.slug}`}
                className="group block h-full rounded-lg border border-limestone bg-white p-7 shadow-card transition-shadow hover:shadow-soft"
              >
                <h3 className="font-display text-3xl text-ink group-hover:text-apex-deep transition-colors">
                  {l.name}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-body line-clamp-3">{l.character}</p>
                <p className="mt-4 text-sm font-semibold text-apex-deep">
                  Building in {l.name} <span aria-hidden="true">→</span>
                </p>
              </Link>
            </Reveal>
          ))}
        </div>
        <Reveal className="mt-12">
          <MediaImage
            src="/media/about-studio.jpg"
            alt="The Apex studio table with material samples, drawings, and a concept model"
            ratio="21/9"
            className="rounded-lg shadow-card"
          />
        </Reveal>
      </Section>

      <CtaSection />
    </>
  );
}
