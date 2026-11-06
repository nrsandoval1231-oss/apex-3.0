import { Link } from "react-router-dom";
import { Seo } from "../lib/seo";
import { Section, ButtonLink } from "../components/Ui";

export default function ThankYou() {
  let summary: { name?: string; projectType?: string; slot?: string } | null = null;
  try {
    const raw = localStorage.getItem("apex-consultation-request");
    if (raw) summary = JSON.parse(raw);
  } catch {
    /* noop */
  }

  return (
    <>
      <Seo
        title="Thank You — Apex Designer Pools"
        description="We've received your consultation request."
        path="/thank-you"
      />
      <Section>
        <div className="mx-auto max-w-2xl text-center">
          <p className="eyebrow">Request received</p>
          <h1 className="mt-4 font-display text-6xl leading-[0.94] text-ink sm:text-7xl">
            Thank you{summary?.name ? `, ${summary.name.split(" ")[0]}` : ""}.
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-body">
            {summary?.projectType
              ? `Your ${summary.projectType.toLowerCase()} request is in the queue.`
              : "Your request is in the queue."}{" "}
            A design consultant will reach out within one business day to schedule an introductory
            call.
          </p>
          {summary?.slot && (
            <p className="mt-4 rounded-lg bg-sand p-4 text-sm text-body">
              You noted a preference for <strong className="text-ink">{summary.slot}</strong>.
              This is a prototype preference, not a confirmed appointment — we'll confirm a real
              time with you directly.
            </p>
          )}
          <div className="mt-8 rounded-lg border border-limestone bg-white p-7 text-left">
            <h2 className="font-display text-2xl text-ink">While you wait</h2>
            <ul className="mt-4 space-y-3 text-body">
              <li>
                <Link to="/projects" className="link-underline font-semibold text-apex-deep">
                  Browse the portfolio
                </Link>{" "}
                — collect the details you love.
              </li>
              <li>
                <Link to="/insights/pool-cost-lubbock" className="link-underline font-semibold text-apex-deep">
                  Read the Lubbock cost guide
                </Link>{" "}
                — arrive with a realistic range.
              </li>
              <li>
                <Link to="/planner" className="link-underline font-semibold text-apex-deep">
                  Try the backyard planner
                </Link>{" "}
                — bring a concept card to your call.
              </li>
            </ul>
          </div>
          <div className="mt-10">
            <ButtonLink to="/" variant="outline">
              Back to home
            </ButtonLink>
          </div>
        </div>
      </Section>
    </>
  );
}
