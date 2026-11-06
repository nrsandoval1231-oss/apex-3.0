import { Seo } from "../lib/seo";
import { Section, ButtonLink } from "../components/Ui";

export default function NotFound() {
  return (
    <>
      <Seo title="Page Not Found — Apex Designer Pools" description="This page could not be found." path="/404" />
      <Section className="min-h-[60vh]">
        <div className="mx-auto max-w-xl py-16 text-center">
          <p className="font-display text-8xl text-apex">404</p>
          <h1 className="mt-4 font-display text-5xl text-ink">This page dried up.</h1>
          <p className="mt-4 text-lg text-body">
            The page you're looking for doesn't exist — but the good stuff is one click away.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <ButtonLink to="/" variant="primary">Back to home</ButtonLink>
            <ButtonLink to="/projects" variant="outline">View projects</ButtonLink>
          </div>
        </div>
      </Section>
    </>
  );
}
