import Link from "next/link";
import {
  ArrowRight,
  Diamond,
  UsersRound,
  ShieldCheck,
  Layers3,
  Waves,
  Sun,
  Droplets,
  House,
  Hammer,
} from "lucide-react";
import { divisions, contact, type Division } from "./data";
import { StockImage, type ImageKey } from "./stock-image";
import { ColoredLion, MarketingBrand } from "./brand";
export function DivisionCards() {
  return (
    <section
      id="services"
      className="division-cards"
      aria-label="Our three specialties"
    >
      {divisions.map((d) => (
        <Link
          className={`division-card theme-${d.theme}`}
          key={d.slug}
          href={`/${d.slug}`}
        >
          <StockImage
            image={d.image}
            decorative
            sizes="(max-width: 760px) 100vw, 33vw"
          />
          <div className="division-card-shade" />
          <ColoredLion />
          <div className="division-card-copy">
            <span className="division-apex" aria-hidden="true">
              <svg viewBox="227 37 537 116">
                <image
                  href="/brand/apex-original-logo.png"
                  width="801"
                  height="191"
                />
              </svg>
            </span>
            <span className="sr-only">APEX </span>
            <h2>{d.name}</h2>
            <p>{d.cardCopy}</p>
          </div>
          <span className="circle-arrow">
            <ArrowRight size={23} />
          </span>
        </Link>
      ))}
    </section>
  );
}
const difference = [
  {
    name: "Exceptional Craftsmanship",
    icon: Diamond,
    copy: "Thoughtful materials. Deliberate details. A finish that feels considered from every angle.",
  },
  {
    name: "One Trusted Team",
    icon: UsersRound,
    copy: "Three specialties connected by one APEX team, bringing a complete perspective to your space.",
  },
  {
    name: "Quality You Can Count On",
    icon: ShieldCheck,
    copy: "A conversation about the right approach for your property, your priorities, and your everyday life.",
  },
  {
    name: "End-to-End Experience",
    icon: Layers3,
    copy: "From the first ideas to the finishing touches, a clear path to the space you envision.",
  },
];
export function DifferenceStrip() {
  return (
    <section className="difference-strip" aria-label="The APEX difference">
      <p>
        THE APEX DIFFERENCE
        <span />
      </p>
      <div>
        {difference.map((item) => (
          <div key={item.name}>
            <item.icon size={32} strokeWidth={1.3} />
            <span>{item.name}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
export function DifferenceSection() {
  return (
    <section id="difference" className="marketing-section difference-section">
      <div className="section-intro">
        <p className="m-kicker">THE APEX DIFFERENCE</p>
        <h2>
          Every detail matters.
          <br />
          So does who you build with.
        </h2>
        <p>
          A beautiful space starts with a clear vision. Bring your ideas, and
          explore what’s possible with a team that sees the whole picture.
        </p>
      </div>
      <div className="difference-grid">
        {difference.map((item, i) => (
          <article key={item.name}>
            <span className="detail-number">0{i + 1}</span>
            <item.icon size={30} strokeWidth={1.2} />
            <h3>{item.name}</h3>
            <p>{item.copy}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
const inspirations: {
  name: string;
  image: ImageKey;
  category: string;
  href: string;
  copy: string;
}[] = [
  {
    name: "An everyday escape",
    image: "ranch-pool",
    category: "Designer Pools",
    href: "/designer-pools",
    copy: "Water, light, and room to unwind.",
  },
  {
    name: "A considered finish",
    image: "coating-floor",
    category: "Concrete Coating",
    href: "/concrete-coating",
    copy: "A seamless look for hardworking spaces.",
  },
  {
    name: "Room for something more",
    image: "kitchen",
    category: "Design & Renovation",
    href: "/design-renovation",
    copy: "Materials and spaces that work together.",
  },
  {
    name: "Life moves outside",
    image: "outdoor",
    category: "Designer Pools",
    href: "/designer-pools",
    copy: "A place to slow down and gather.",
  },
  {
    name: "Make space for life",
    image: "interior",
    category: "Design & Renovation",
    href: "/design-renovation",
    copy: "Warmth, texture, and thoughtful layouts.",
  },
  {
    name: "A complete perspective",
    image: "architecture",
    category: "APEX",
    href: "/contact",
    copy: "Architecture, water, and landscape in conversation.",
  },
];
export function InspirationGallery({ full = false }: { full?: boolean }) {
  return (
    <section id="inspiration" className="marketing-section inspiration-section">
      <div className="section-heading">
        <div>
          <p className="m-kicker">IMAGINE YOUR NEXT CHAPTER</p>
          {full ? (
            <h1>Inspiration &amp; Possibilities</h1>
          ) : (
            <h2>Inspiration &amp; Possibilities</h2>
          )}
        </div>
        {!full && (
          <Link href="/inspiration" className="text-link">
            Explore the possibilities <ArrowRight size={19} />
          </Link>
        )}
      </div>
      <p className="stock-disclosure">
        A collection of stock photography and supplied illustrative imagery to
        spark ideas. These spaces are inspiration, not completed APEX projects.
      </p>
      <div className="inspiration-grid">
        {inspirations.slice(0, full ? 6 : 3).map((item) => (
          <Link href={item.href} className="inspiration-tile" key={item.name}>
            <div>
              <StockImage
                image={item.image}
                sizes="(max-width: 760px) 100vw, 33vw"
              />
              <span className="inspiration-tag">{item.category}</span>
            </div>
            <p>{item.copy}</p>
            <h3>
              {item.name}
              <ArrowRight size={22} />
            </h3>
          </Link>
        ))}
      </div>
    </section>
  );
}
export function ProcessSection({ division }: { division?: { slug: string } }) {
  return (
    <section id="process" className="marketing-section process-section">
      <div className="section-intro">
        <p className="m-kicker">FROM POSSIBILITY TO A PLAN</p>
        <h2>
          Your vision.
          <br />A thoughtful way forward.
        </h2>
        <p>
          Every property is different. Start with a conversation about yours.
        </p>
        <Link
          href={division ? `/contact?division=${division.slug}` : "/contact"}
          className="text-link"
        >
          Let’s talk about your project <ArrowRight size={18} />
        </Link>
      </div>
      <ol>
        {[
          {
            name: "Start with your vision",
            copy: "Tell us how you want your space to look, feel, and work. Share your priorities and the ideas you’ve been saving.",
          },
          {
            name: "Explore the possibilities",
            copy: "Discuss your property, the scope, and the materials. We’ll help you understand the decisions ahead.",
          },
          {
            name: "Bring it all together",
            copy: "Agree on a plan, scope, and next steps before work begins. The details belong in the conversation from the start.",
          },
        ].map((step, i) => (
          <li key={step.name}>
            <span>0{i + 1}</span>
            <div>
              <h3>{step.name}</h3>
              <p>{step.copy}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
export function Invitation({ division }: { division?: Division }) {
  return (
    <section className={`invitation theme-${division?.theme ?? "parent"}`}>
      <StockImage
        image={
          division?.theme === "pools"
            ? "night-pool"
            : (division?.image ?? "stone-villa")
        }
        decorative
      />
      <div />
      <p className="m-kicker">LET’S GET IT DONE.</p>
      <h2>
        Your next chapter
        <br />
        starts right here.
      </h2>
      <p>One space. A world of possibility.</p>
      <Link
        className="m-button m-button-primary"
        href={`/contact${division ? `?division=${division.slug}` : ""}`}
      >
        Start a Project
        <ArrowRight size={20} />
      </Link>
    </section>
  );
}
export function DivisionExperience({ division }: { division: Division }) {
  const icons =
    division.theme === "pools"
      ? [Waves, Sun, Droplets, Layers3]
      : division.theme === "coatings"
        ? [ShieldCheck, Diamond, Layers3, Droplets]
        : [House, Layers3, Sun, Hammer];
  return (
    <div className={`theme-${division.theme}`}>
      <section className="marketing-hero division-hero">
        <StockImage
          className="division-hero-image"
          image={division.image}
          priority
          portrait
        />
        <div className="hero-shade" />
        <div className="hero-content">
          <p className="m-eyebrow">
            <span />
            APEX {division.name.toUpperCase()}
          </p>
          <h1>{division.headline}</h1>
          <p className="hero-description">{division.description}</p>
          <div className="hero-actions">
            <Link
              className="m-button m-button-primary"
              href={`/contact?division=${division.slug}`}
            >
              {division.cta}
              <ArrowRight size={21} />
            </Link>
            <Link className="m-button m-button-outline" href="/inspiration">
              Explore Inspiration
            </Link>
          </div>
        </div>
        <span className="hero-stock-label">
          {division.theme === "coatings"
            ? "Supplied image"
            : division.theme === "pools"
              ? "Illustrative imagery \u00b7 Supplied images"
              : "Architectural inspiration \u00b7 Stock photography"}
        </span>
      </section>
      <section
        className="division-feature-strip"
        aria-label={`${division.name} specialties`}
      >
        {division.features.map((feature, i) => {
          const Icon = icons[i];
          return (
            <div key={feature}>
              <Icon size={32} strokeWidth={1.3} />
              <span>{feature}</span>
            </div>
          );
        })}
      </section>
      <section
        className="division-service-cards"
        aria-label={`Explore ${division.name}`}
      >
        {division.services.map((service, i) => (
          <Link href={`#service-${i}`} key={service.name}>
            <StockImage
              image={service.image}
              sizes="(max-width: 760px) 100vw, 33vw"
            />
            <div />
            <h2>{service.name}</h2>
            <span className="circle-arrow">
              <ArrowRight size={22} />
            </span>
          </Link>
        ))}
      </section>
      <section className="marketing-section service-details">
        <p className="m-kicker">DESIGNED AROUND YOUR LIFE</p>
        <h2>Explore what’s possible.</h2>
        {division.services.map((service, i) => (
          <article id={`service-${i}`} key={service.name}>
            <span className="detail-number">0{i + 1}</span>
            <h3>{service.name}</h3>
            <p>{service.copy}</p>
            <Link
              href={`/contact?division=${division.slug}`}
              className="text-link"
            >
              Discuss your ideas <ArrowRight size={18} />
            </Link>
          </article>
        ))}
      </section>
      <ProcessSection division={division} />
      <Invitation division={division} />
    </div>
  );
}
export function MarketingFooter() {
  return (
    <footer className="marketing-footer">
      <div className="footer-main">
        <div>
          <MarketingBrand />
          <p>
            One company. Three specialties.
            <br />
            APEX gets it done.
          </p>
        </div>
        <nav aria-label="Services">
          {divisions.map((d) => (
            <Link href={`/${d.slug}`} key={d.slug}>
              {d.name}
            </Link>
          ))}
        </nav>
        <nav aria-label="Company">
          <Link href="/inspiration">Inspiration &amp; Possibilities</Link>
          <Link href="/company">Company</Link>
          <Link href="/contact">Start a Project</Link>
        </nav>
        <div>
          <p>LET’S TALK ABOUT YOUR SPACE</p>
          <a href={contact.phoneHref} className="footer-phone">
            {contact.phone}
          </a>
          <a href="mailto:travis@apexgetsitdone.com">
            travis@apexgetsitdone.com
          </a>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} APEX. All rights reserved.</span>
        <span>
          Illustrative imagery for inspiration. See photography credits for
          sources.
        </span>
        <Link href="/image-credits">Photography credits</Link>
        <Link href="/today">Staff sign-in</Link>
        <a href="https://apexgetsitdone.com/apex-privacy-policy/">Privacy</a>
      </div>
    </footer>
  );
}
