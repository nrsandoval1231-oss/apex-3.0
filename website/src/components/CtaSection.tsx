import { Link } from "react-router-dom";
import { cta, site } from "../data/site";
import { Reveal } from "./Reveal";
import { Eyebrow, ButtonLink } from "./Ui";

/** Closing consultation section reused across pages. */
export function CtaSection({
  title = "Let's look at your backyard together.",
  lede = "A discovery consultation is a conversation, not a commitment. We'll talk through your site, your ideas, and your budget — and you'll leave knowing exactly what the next step looks like.",
}: {
  title?: string;
  lede?: string;
}) {
  return (
    <section className="on-dark relative overflow-hidden bg-ink-deep text-white caustic">
      <div className="mx-auto max-w-7xl px-5 sm:px-8 py-20 md:py-28">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          <Reveal className="lg:col-span-7">
            <Eyebrow>Start the conversation</Eyebrow>
            <h2 className="font-display text-5xl sm:text-6xl lg:text-7xl leading-[0.96]">{title}</h2>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-white/75">{lede}</p>
            <ol className="mt-8 space-y-3 text-white/70">
              <li className="flex gap-3">
                <span className="font-display text-apex text-xl leading-6">1</span>
                We review your project details within one business day.
              </li>
              <li className="flex gap-3">
                <span className="font-display text-apex text-xl leading-6">2</span>
                A design consultant schedules an introductory call.
              </li>
              <li className="flex gap-3">
                <span className="font-display text-apex text-xl leading-6">3</span>
                If the project is a fit, the next step is a site consultation.
              </li>
            </ol>
          </Reveal>
          <Reveal className="lg:col-span-5" delay={120}>
            <div className="rounded-lg border border-white/12 bg-white/[0.04] p-8">
              <p className="font-display text-3xl text-mint leading-none">Two ways to begin</p>
              <div className="mt-6 flex flex-col gap-3">
                <ButtonLink to={cta.primary.to} variant="primary" className="w-full">
                  {cta.primary.label}
                </ButtonLink>
                <ButtonLink to={cta.secondary.to} variant="outlineLight" className="w-full">
                  {cta.secondary.label}
                </ButtonLink>
              </div>
              <p className="mt-5 text-center text-sm text-white/55">
                Prefer to talk?{" "}
                <a href={site.phoneHref} className="font-semibold text-mint hover:text-white transition-colors">
                  {site.phone}
                </a>
              </p>
              <p className="mt-4 text-center text-xs leading-relaxed text-white/45">
                Your information stays private. No spam, no pressure — we respond within one business day.
              </p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

export function Breadcrumbs({ items }: { items: { name: string; path?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-8">
      <ol className="flex flex-wrap items-center gap-2 text-sm text-body">
        <li>
          <Link to="/" className="hover:text-ink transition-colors">
            Home
          </Link>
        </li>
        {items.map((it, i) => (
          <li key={i} className="flex items-center gap-2">
            <span aria-hidden="true" className="text-limestone">/</span>
            {it.path ? (
              <Link to={it.path} className="hover:text-ink transition-colors">
                {it.name}
              </Link>
            ) : (
              <span aria-current="page" className="text-ink font-medium">
                {it.name}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Slim dark page hero used on interior pages. */
export function PageHero({
  eyebrow,
  title,
  lede,
  image,
  imageAlt,
}: {
  eyebrow: string;
  title: string;
  lede?: string;
  image?: string;
  imageAlt?: string;
}) {
  return (
    <section className="on-dark relative overflow-hidden bg-ink-deep text-white">
      {image && (
        <div className="absolute inset-0" aria-hidden="true">
          <img src={image} alt={imageAlt ?? ""} className="h-full w-full object-cover opacity-40" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-deep via-ink-deep/60 to-ink-deep/40" />
        </div>
      )}
      <div className="relative mx-auto max-w-7xl px-5 sm:px-8 pt-20 pb-16 md:pt-28 md:pb-24">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="max-w-4xl font-display text-6xl sm:text-7xl lg:text-8xl leading-[0.94]">{title}</h1>
        {lede && <p className="mt-6 max-w-2xl text-lg leading-relaxed text-white/75">{lede}</p>}
      </div>
    </section>
  );
}
