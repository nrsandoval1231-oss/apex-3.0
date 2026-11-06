import { Link, useParams } from "react-router-dom";
import { Seo, breadcrumbLd } from "../lib/seo";
import { getArticle, articles } from "../data/articles";
import { Reveal } from "../components/Reveal";
import { Breadcrumbs, CtaSection } from "../components/CtaSection";
import { Section } from "../components/Ui";
import NotFound from "./NotFound";
import type { ReactNode } from "react";

function renderBody(body: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flushList = (key: string) => {
    if (list.length) {
      out.push(
        <ul key={key}>
          {list.map((li, i) => (
            <li key={i}>{li}</li>
          ))}
        </ul>
      );
      list = [];
    }
  };
  body.forEach((p, i) => {
    if (p.startsWith("## ")) {
      flushList(`l${i}`);
      out.push(<h2 key={i}>{p.slice(3)}</h2>);
    } else if (p.startsWith("- ")) {
      list.push(p.slice(2));
    } else {
      flushList(`l${i}`);
      out.push(<p key={i}>{p}</p>);
    }
  });
  flushList("end");
  return out;
}

export default function ArticleDetail() {
  const { slug } = useParams();
  const article = slug ? getArticle(slug) : undefined;
  if (!article) return <NotFound />;

  const others = articles.filter((a) => a.slug !== article.slug);

  return (
    <>
      <Seo
        title={`${article.title} | Apex Insights`}
        description={article.excerpt}
        path={`/insights/${article.slug}`}
        image={article.hero}
        jsonLd={[
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Insights", path: "/insights" },
            { name: article.title, path: `/insights/${article.slug}` },
          ]),
          {
            "@context": "https://schema.org",
            "@type": "Article",
            headline: article.title,
            description: article.excerpt,
            author: { "@type": "Organization", name: "Apex Designer Pools" },
            image: article.hero,
          },
        ]}
      />

      <section className="on-dark relative overflow-hidden bg-ink-deep text-white">
        <div className="absolute inset-0" aria-hidden="true">
          <img src={article.hero} alt="" className="h-full w-full object-cover opacity-35" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-deep via-ink-deep/70 to-ink-deep/40" />
        </div>
        <div className="relative mx-auto max-w-4xl px-5 sm:px-8 pt-24 pb-16 md:pt-32 md:pb-20">
          <p className="eyebrow !text-mint">
            {article.category} · {article.readingTime}
          </p>
          <h1 className="mt-4 font-display text-5xl leading-[0.95] sm:text-6xl lg:text-7xl">
            {article.title}
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-white/75">{article.excerpt}</p>
        </div>
      </section>

      <Section>
        <div className="mx-auto max-w-3xl">
          <Breadcrumbs
            items={[{ name: "Insights", path: "/insights" }, { name: article.title }]}
          />
          <article className="prose-apex text-lg">
            {renderBody(article.body.slice(0, 2))}
            <Reveal>
              <blockquote className="my-10 border-l-4 border-apex pl-6 font-display text-3xl leading-tight text-ink">
                {article.pullQuote}
              </blockquote>
            </Reveal>
            {renderBody(article.body.slice(2))}
          </article>

          <div className="mt-14 border-t border-limestone pt-10">
            <h2 className="font-display text-3xl text-ink">Keep reading</h2>
            <ul className="mt-6 grid gap-5 sm:grid-cols-2">
              {others.map((a) => (
                <li key={a.slug} className="rounded-lg border border-limestone bg-white p-6 shadow-card">
                  <Link
                    to={`/insights/${a.slug}`}
                    className="font-display text-xl leading-tight text-ink hover:text-apex-deep transition-colors"
                  >
                    {a.title}
                  </Link>
                  <p className="mt-2 text-sm text-body line-clamp-2">{a.excerpt}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <CtaSection
        title="Want the numbers for your yard?"
        lede="Guides get you to a planning range. A site study gets you to an itemized proposal."
      />
    </>
  );
}
