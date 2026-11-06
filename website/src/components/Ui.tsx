import { Link } from "react-router-dom";
import type { ReactNode } from "react";

const base =
  "inline-flex items-center justify-center gap-2 font-semibold transition-all duration-200 select-none rounded-[4px] text-[1.02rem]";

const variants = {
  primary:
    "bg-apex text-ink-deep hover:bg-apex-deep hover:text-white px-7 py-3.5 shadow-[0_10px_30px_-10px_rgb(161_204_202/0.5)]",
  dark: "bg-ink text-white hover:bg-ink-deep px-7 py-3.5",
  outline:
    "border border-ink/25 text-ink hover:border-ink hover:bg-ink hover:text-white px-7 py-3.5",
  outlineLight:
    "border border-white/35 text-white hover:border-mint hover:text-mint px-7 py-3.5",
  ghost: "text-apex-deep link-underline px-0 py-1",
};

export function ButtonLink({
  to,
  variant = "primary",
  children,
  className = "",
  ...rest
}: {
  to: string;
  variant?: keyof typeof variants;
  children: ReactNode;
  className?: string;
} & Record<string, unknown>) {
  return (
    <Link to={to} className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </Link>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow mb-4">{children}</p>;
}

export function Section({
  children,
  dark = false,
  className = "",
  id,
  caustic = false,
}: {
  children: ReactNode;
  dark?: boolean;
  className?: string;
  id?: string;
  caustic?: boolean;
}) {
  return (
    <section
      id={id}
      className={`${dark ? "on-dark bg-ink-deep text-white" : "bg-canvas text-ink"} ${
        caustic ? "caustic" : ""
      } ${className}`}
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8 py-16 md:py-24 lg:py-28">{children}</div>
    </section>
  );
}

export function SectionHeader({
  eyebrow,
  title,
  lede,
  align = "left",
}: {
  eyebrow: string;
  title: string;
  lede?: string;
  align?: "left" | "center";
}) {
  return (
    <div className={`max-w-3xl ${align === "center" ? "mx-auto text-center" : ""} mb-12 md:mb-16`}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="font-display text-5xl sm:text-6xl lg:text-7xl leading-[0.96]">{title}</h2>
      {lede && (
        <p className="mt-5 text-lg leading-relaxed text-body [.on-dark_&]:text-white/75">{lede}</p>
      )}
    </div>
  );
}

export function Accordion({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="divide-y divide-limestone border-y border-limestone">
      {items.map((item, i) => (
        <details key={i} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold text-ink [&::-webkit-details-marker]:hidden">
            {item.q}
            <span
              aria-hidden="true"
              className="shrink-0 text-apex-deep text-2xl leading-none transition-transform duration-300 group-open:rotate-45"
            >
              +
            </span>
          </summary>
          <p className="mt-4 max-w-3xl leading-relaxed text-body">{item.a}</p>
        </details>
      ))}
    </div>
  );
}

export function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="font-display text-4xl md:text-5xl text-apex">{value}</p>
      <p className="mt-1 text-sm text-white/65 leading-snug">{label}</p>
    </div>
  );
}
