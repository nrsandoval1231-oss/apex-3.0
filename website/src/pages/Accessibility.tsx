import { Seo } from "../lib/seo";
import { site } from "../data/site";
import { Section } from "../components/Ui";

export default function Accessibility() {
  return (
    <>
      <Seo
        title="Accessibility Statement — Apex Designer Pools"
        description="Our commitment to an accessible website for every visitor."
        path="/accessibility"
      />
      <Section>
        <div className="mx-auto max-w-3xl">
          <p className="eyebrow">Accessibility</p>
          <h1 className="mt-4 mb-10 font-display text-5xl text-ink sm:text-6xl">
            Accessibility statement
          </h1>
          <div className="prose-apex">
            <p>
              Apex Designer Pools is committed to a website that works for everyone, including
              visitors using screen readers, keyboard navigation, voice control, or magnification.
              Our target is WCAG 2.2 Level AA.
            </p>
            <h2>What this site does</h2>
            <ul>
              <li>Semantic HTML with a logical heading structure on every page</li>
              <li>Full keyboard operability — navigation, filters, sliders, planner, and forms</li>
              <li>Visible focus indicators and a skip-to-content link</li>
              <li>Alternative text for meaningful images; decorative imagery hidden from assistive technology</li>
              <li>Respects your device's reduced-motion preference for all animation</li>
              <li>Color contrast meeting WCAG AA for body text and controls</li>
              <li>Form fields with persistent labels and accessible error messages — never placeholder-only</li>
              <li>Touch-friendly before/after controls with keyboard alternatives</li>
            </ul>
            <h2>Known limitations</h2>
            <p>
              This is a prototype. Prototype imagery and AI-assisted placeholder media may not yet
              reflect final photography. If you encounter a barrier, we want to know.
            </p>
            <h2>Feedback</h2>
            <p>
              Contact us at{" "}
              <a href={`mailto:${site.email}`} className="link-underline text-apex-deep">
                {site.email}
              </a>{" "}
              or {site.phone}. We aim to respond to accessibility feedback within two business days.
            </p>
          </div>
        </div>
      </Section>
    </>
  );
}
