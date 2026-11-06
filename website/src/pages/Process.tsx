import { Seo } from "../lib/seo";
import { processSteps } from "../data/company";
import { Reveal } from "../components/Reveal";
import { CtaSection, PageHero } from "../components/CtaSection";
import { Section, ButtonLink } from "../components/Ui";

export default function Process() {
  return (
    <>
      <Seo
        title="The Apex Design-and-Build Process — Lubbock Pool Builder"
        description="Seven steps from discovery consultation to first swim: site study, 3D design, itemized proposal, permits, construction, orientation, and ongoing care."
        path="/process"
      />
      <PageHero
        eyebrow="How we work"
        title="A process built on no surprises."
        lede="Most pool horror stories are process failures, not construction failures. Here's exactly how an Apex project runs — and what you're owed at every step."
        image="/media/plan-concept.jpg"
      />
      <Section>
        <ol className="relative space-y-0">
          {processSteps.map((s, i) => (
            <Reveal as="li" key={s.n}>
              <div
                className={`grid gap-6 border-l-2 border-limestone pb-16 pl-8 md:grid-cols-12 md:gap-10 ${
                  i === processSteps.length - 1 ? "pb-4" : ""
                } relative`}
              >
                <span
                  aria-hidden="true"
                  className="absolute -left-[9px] top-1 h-4 w-4 rounded-full border-2 border-apex bg-canvas"
                />
                <div className="md:col-span-3">
                  <p className="font-display text-6xl leading-none text-apex/80">
                    {String(s.n).padStart(2, "0")}
                  </p>
                  <h2 className="mt-2 font-display text-3xl text-ink">{s.title}</h2>
                  <p className="mt-1 text-sm font-bold uppercase tracking-wider text-apex-deep">
                    {s.duration}
                  </p>
                </div>
                <p className="max-w-2xl text-lg leading-relaxed text-body md:col-span-9">{s.text}</p>
              </div>
            </Reveal>
          ))}
        </ol>
        <Reveal className="mt-8">
          <div className="rounded-lg bg-ink p-8 text-white md:p-10">
            <h2 className="font-display text-3xl text-mint">The standing commitments</h2>
            <ul className="mt-5 grid gap-4 sm:grid-cols-2">
              <li>Weekly photo updates during construction — without you asking.</li>
              <li>A clean, safe site at the end of every working day.</li>
              <li>One named project manager who answers when you call.</li>
              <li>Warranty work prioritized over new projects, with a 48-hour response commitment.</li>
            </ul>
            <div className="mt-8">
              <ButtonLink to="/contact" variant="primary">
                Start with a discovery consultation
              </ButtonLink>
            </div>
          </div>
        </Reveal>
      </Section>
      <CtaSection />
    </>
  );
}
