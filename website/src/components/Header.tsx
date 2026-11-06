import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { nav, site, cta } from "../data/site";
import { Logo } from "./Logo";

export function Header() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="sticky top-0 z-50 border-b border-white/10 bg-ink/95 backdrop-blur supports-[backdrop-filter]:bg-ink/85">
        <div className="mx-auto flex h-16 md:h-[76px] max-w-7xl items-center justify-between px-5 sm:px-8">
          <Link to="/" aria-label="Apex Designer Pools — home" className="shrink-0">
            <Logo dark />
          </Link>

          <nav aria-label="Primary" className="hidden lg:block">
            <ul className="flex items-center gap-7">
              {nav.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    className={({ isActive }) =>
                      `text-[0.95rem] font-medium tracking-wide transition-colors link-underline ${
                        isActive ? "text-mint" : "text-white/80 hover:text-white"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="hidden lg:flex items-center gap-5">
            <a
              href={site.phoneHref}
              className="text-white/80 hover:text-mint text-sm font-semibold tracking-wide transition-colors"
            >
              {site.phone}
            </a>
            <Link
              to={cta.primary.to}
              className="rounded-[4px] bg-apex px-5 py-2.5 text-[0.95rem] font-bold text-ink-deep transition-colors hover:bg-mint"
            >
              {cta.primary.label}
            </Link>
          </div>

          <div className="flex items-center gap-3 lg:hidden">
            <a
              href={site.phoneHref}
              aria-label={`Call Apex at ${site.phone}`}
              className="rounded-[4px] border border-white/25 p-2.5 text-white"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
            </a>
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              aria-controls="mobile-nav"
              aria-label={open ? "Close menu" : "Open menu"}
              className="rounded-[4px] border border-white/25 p-2.5 text-white"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                {open ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M3 6h18M3 12h18M3 18h18" />}
              </svg>
            </button>
          </div>
        </div>

        {open && (
          <nav id="mobile-nav" aria-label="Mobile" className="border-t border-white/10 bg-ink lg:hidden">
            <ul className="px-5 py-4 space-y-1">
              {nav.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) =>
                      `block rounded-[4px] px-3 py-3 text-lg font-medium ${
                        isActive ? "bg-white/10 text-mint" : "text-white/85"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
              <li className="pt-3 flex flex-col gap-2">
                <Link
                  to={cta.primary.to}
                  onClick={() => setOpen(false)}
                  className="rounded-[4px] bg-apex px-4 py-3.5 text-center font-bold text-ink-deep"
                >
                  {cta.primary.label}
                </Link>
                <Link
                  to={cta.secondary.to}
                  onClick={() => setOpen(false)}
                  className="rounded-[4px] border border-white/30 px-4 py-3.5 text-center font-semibold text-white"
                >
                  {cta.secondary.label}
                </Link>
              </li>
            </ul>
          </nav>
        )}
      </header>
    </>
  );
}
