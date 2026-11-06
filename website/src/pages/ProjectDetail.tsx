import { Link, useParams } from "react-router-dom";
import { Seo, breadcrumbLd } from "../lib/seo";
import { getProject, projects } from "../data/projects";
import { getArticle } from "../data/articles";
import { MediaImage } from "../components/MediaImage";
import { BeforeAfter } from "../components/BeforeAfter";
import { Reveal } from "../components/Reveal";
import { Breadcrumbs, CtaSection } from "../components/CtaSection";
import { ButtonLink, Eyebrow, Section } from "../components/Ui";
import NotFound from "./NotFound";

export default function ProjectDetail() {
  const { slug } = useParams();
  const project = slug ? getProject(slug) : undefined;
  if (!project) return <NotFound />;

  const related = projects.filter((p) => p.slug !== project.slug).slice(0, 3);
  const relatedArticles = project.relatedInsights
    .map(getArticle)
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  return (
    <>
      <Seo
        title={`${project.title} — ${project.location} Pool Project | Apex Designer Pools`}
        description={project.excerpt}
        path={`/projects/${project.slug}`}
        image={project.hero}
        jsonLd={breadcrumbLd([
          { name: "Home", path: "/" },
          { name: "Projects", path: "/projects" },
          { name: project.title, path: `/projects/${project.slug}` },
        ])}
      />

      {/* Hero */}
      <section className="on-dark relative overflow-hidden bg-ink-deep text-white">
        <div className="absolute inset-0" aria-hidden="true">
          <img src={project.hero} alt="" className="h-full w-full object-cover opacity-45" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-deep via-ink-deep/55 to-ink-deep/30" />
        </div>
        <div className="relative mx-auto max-w-7xl px-5 sm:px-8 pt-24 pb-16 md:pt-36 md:pb-24">
          <p className="eyebrow !text-mint mb-4">
            {project.location} · {project.poolType} · {project.style}
          </p>
          <h1 className="max-w-4xl font-display text-6xl leading-[0.94] sm:text-7xl lg:text-8xl">
            {project.title}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-white/80">{project.excerpt}</p>
        </div>
      </section>

      {/* Gallery */}
      <Section className="!py-12 md:!py-16">
        <Breadcrumbs
          items={[{ name: "Projects", path: "/projects" }, { name: project.title }]}
        />
        <div className="grid gap-5 md:grid-cols-3">
          {project.gallery.map((g, i) => (
            <MediaImage
              key={i}
              src={g.src}
              alt={g.alt}
              ratio={i === 0 ? "16/10" : "16/10"}
              priority={i === 0}
              className={`rounded-md ${i === 0 ? "md:col-span-2 md:row-span-2 md:!aspect-auto md:h-full" : ""}`}
            />
          ))}
        </div>
      </Section>

      {/* Story */}
      <Section className="!pt-0">
        <div className="grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-12">
            <Reveal>
              <div>
                <Eyebrow>Design brief</Eyebrow>
                <p className="text-xl leading-relaxed text-ink">{project.brief}</p>
              </div>
            </Reveal>
            <Reveal>
              <div>
                <Eyebrow>The site challenge</Eyebrow>
                <p className="text-lg leading-relaxed text-body">{project.challenge}</p>
              </div>
            </Reveal>
            <Reveal>
              <div>
                <Eyebrow>The Apex solution</Eyebrow>
                <p className="text-lg leading-relaxed text-body">{project.solution}</p>
              </div>
            </Reveal>
            <Reveal>
              <aside className="rounded-lg border-l-4 border-mint bg-sand p-7">
                <h2 className="font-display text-2xl text-ink">From the plan set</h2>
                <p className="mt-3 leading-relaxed text-body">{project.planNote}</p>
              </aside>
            </Reveal>
          </div>

          <div className="lg:col-span-5">
            <Reveal delay={100}>
              <dl className="rounded-lg border border-limestone bg-white p-8 shadow-card">
                <h2 className="font-display text-3xl text-ink mb-6">Project facts</h2>
                <div className="space-y-5">
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Location</dt>
                    <dd className="mt-1 text-ink">
                      <Link
                        to={`/service-areas/${project.locationSlug}`}
                        className="link-underline font-medium text-apex-deep"
                      >
                        {project.location}, Texas
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Pool dimensions</dt>
                    <dd className="mt-1 text-ink">{project.dimensions}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Investment</dt>
                    <dd className="mt-1 text-ink">{project.investment}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Timeline</dt>
                    <dd className="mt-1 text-ink">{project.timeline}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Scope</dt>
                    <dd className="mt-1">
                      <ul className="list-disc space-y-1 pl-5 text-ink">
                        {project.scope.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase tracking-wider text-body">Features</dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {project.features.map((f) => (
                        <span key={f} className="rounded-full bg-sand px-2.5 py-1 text-xs font-semibold text-body">
                          {f}
                        </span>
                      ))}
                    </dd>
                  </div>
                </div>
              </dl>
            </Reveal>
          </div>
        </div>
      </Section>

      {/* Materials */}
      <Section className="bg-sand">
        <Eyebrow>Materials & finishes</Eyebrow>
        <h2 className="mb-10 font-display text-5xl text-ink">Chosen for West Texas.</h2>
        <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
          {project.materials.map((m) => (
            <div key={m.label} className="border-t-2 border-ink/80 pt-4">
              <dt className="text-xs font-bold uppercase tracking-wider text-body">{m.label}</dt>
              <dd className="mt-1.5 font-medium text-ink">{m.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      {/* Before / After */}
      {project.beforeAfter && (
        <Section>
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <Reveal className="lg:col-span-4">
              <Eyebrow>Transformation</Eyebrow>
              <h2 className="font-display text-5xl leading-[0.96]">Before, and after.</h2>
              <p className="mt-5 leading-relaxed text-body">
                Drag the divider to compare the site as we found it with the finished environment.
              </p>
            </Reveal>
            <Reveal className="lg:col-span-8" delay={100}>
              <BeforeAfter
                before={project.beforeAfter.before}
                after={project.beforeAfter.after}
                beforeAlt={project.beforeAfter.beforeAlt}
                afterAlt={project.beforeAfter.afterAlt}
              />
            </Reveal>
          </div>
        </Section>
      )}

      {/* Related */}
      <Section className={project.beforeAfter ? "bg-sand" : ""}>
        <div className="grid gap-12 lg:grid-cols-2">
          <div>
            <Eyebrow>Keep exploring</Eyebrow>
            <h2 className="mb-8 font-display text-4xl text-ink">Related projects</h2>
            <ul className="space-y-5">
              {related.map((p) => (
                <li key={p.slug}>
                  <Link to={`/projects/${p.slug}`} className="group flex items-center gap-5">
                    <span className="block h-16 w-24 shrink-0 overflow-hidden rounded">
                      <img
                        src={p.hero}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                    </span>
                    <span>
                      <span className="block font-display text-xl leading-tight text-ink group-hover:text-apex-deep transition-colors">
                        {p.title}
                      </span>
                      <span className="text-sm text-body">
                        {p.location} · {p.poolType}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Eyebrow>Related reading</Eyebrow>
            <h2 className="mb-8 font-display text-4xl text-ink">From the learning center</h2>
            <ul className="space-y-5">
              {relatedArticles.map((a) => (
                <li key={a.slug} className="rounded-lg border border-limestone bg-white p-6 shadow-card">
                  <p className="eyebrow !text-[0.68rem]">{a.category}</p>
                  <Link
                    to={`/insights/${a.slug}`}
                    className="mt-2 block font-display text-2xl leading-tight text-ink hover:text-apex-deep transition-colors"
                  >
                    {a.title}
                  </Link>
                  <p className="mt-2 text-sm text-body line-clamp-2">{a.excerpt}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-14 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
          <ButtonLink to="/planner" variant="primary">
            Start your own concept
          </ButtonLink>
          <ButtonLink to="/projects" variant="outline">
            Back to all projects
          </ButtonLink>
        </div>
      </Section>

      <CtaSection />
    </>
  );
}
