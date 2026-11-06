import { Seo } from "../lib/seo";
import { site } from "../data/site";
import { Section } from "../components/Ui";

export default function Privacy() {
  return (
    <>
      <Seo
        title="Privacy Policy — Apex Designer Pools"
        description="How Apex collects, uses, and protects your information."
        path="/privacy"
      />
      <Section>
        <div className="mx-auto max-w-3xl">
          <p className="eyebrow">Privacy</p>
          <h1 className="mt-4 mb-10 font-display text-5xl text-ink sm:text-6xl">Privacy policy</h1>
          <div className="prose-apex">
            <p>
              <strong>Prototype notice:</strong> this is template policy copy for the Apex prototype
              website. Replace with counsel-reviewed language before launch.
            </p>
            <h2>What we collect</h2>
            <p>
              When you request a consultation or use the planner, we ask for your name, contact
              details, ZIP code, and project preferences. If you choose to share photos or property
              details, we receive those too.
            </p>
            <h2>How we use it</h2>
            <ul>
              <li>To respond to your request and prepare for your consultation</li>
              <li>To schedule calls and site visits you ask for</li>
              <li>To improve this website's content and performance</li>
            </ul>
            <p>
              We do not sell your information. We do not share it with third parties except the
              service providers required to operate this website and our scheduling tools.
            </p>
            <h2>Prototype data handling</h2>
            <p>
              In this prototype build, planner selections and form submissions are stored only in
              your own browser (localStorage) and are never transmitted to a server. Clearing your
              browser storage removes them entirely.
            </p>
            <h2>Your choices</h2>
            <p>
              You may ask us to correct or delete your information at any time by emailing{" "}
              <a href={`mailto:${site.email}`} className="link-underline text-apex-deep">
                {site.email}
              </a>{" "}
              or calling {site.phone}.
            </p>
          </div>
        </div>
      </Section>
    </>
  );
}
