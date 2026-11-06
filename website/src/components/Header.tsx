import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { nav, site, cta } from "../data/site";
import { Logo } from "./Logo";

export function Header() {
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [scrolled, setScrolled] = useState(() => window.scrollY > 12);
  const { pathname } = useLocation();
  const home = pathname === "/";
  const transparent = home && !scrolled;

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 12);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header
        className={`${home ? "fixed inset-x-0 top-0" : "sticky top-0"} z-50 border-b transition-colors duration-300 ${
          transparent
            ? "border-transparent bg-gradient-to-b from-black/45 to-transparent text-white"
            : "border-white/10 bg-ink/95 text-white backdrop-blur supports-[backdrop-filter]:bg-ink/90"
        }`}
      >
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:min-h-[76px] sm:px-8">
          <Link to="/" aria-label="Apex Designer Pools — home" className="min-w-0 shrink">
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
                        isActive ? "text-mint" : "text-white/85 hover:text-white"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="hidden shrink-0 items-center gap-5 lg:flex">
            <a href={site.phoneHref} className="text-sm font-semibold tracking-wide text-white/85 transition-colors hover:text-mint">
              {site.phone}
            </a>
            <Link to={cta.primary.to} className="rounded-[4px] bg-apex px-5 py-2.5 text-[0.95rem] font-bold text-ink-deep transition-colors hover:bg-mint">
              {cta.primary.label}
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <a href={site.phoneHref} aria-label={`Call Apex at ${site.phone}`} className="grid min-h-11 min-w-11 place-items-center rounded-[4px] border border-white/35 p-2.5 text-white">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
            </a>
            <button
              ref={menuButton}
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              aria-controls="mobile-nav"
              aria-label={open ? "Close menu" : "Open menu"}
              className="grid min-h-11 min-w-11 place-items-center rounded-[4px] border border-white/35 p-2.5 text-white"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                {open ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M3 6h18M3 12h18M3 18h18" />}
              </svg>
            </button>
          </div>
        </div>

        {open && (
          <nav id="mobile-nav" aria-label="Mobile" className="absolute inset-x-0 top-full max-h-[calc(100svh-4rem)] overflow-y-auto border-t border-white/10 bg-ink/98 shadow-2xl backdrop-blur lg:hidden">
            <ul className="mx-auto max-w-7xl space-y-1 px-4 py-4 sm:px-8">
              {nav.map((item) => (
                <li key={item.to}>
                  <NavLink to={item.to} onClick={() => setOpen(false)} className={({ isActive }) => `block rounded-[4px] px-3 py-3 text-lg font-medium ${isActive ? "bg-white/10 text-mint" : "text-white/90 hover:bg-white/5"}`}>
                    {item.label}
                  </NavLink>
                </li>
              ))}
              <li className="flex flex-col gap-2 pt-3 sm:flex-row">
                <Link to={cta.primary.to} onClick={() => setOpen(false)} className="rounded-[4px] bg-apex px-4 py-3.5 text-center font-bold text-ink-deep">
                  {cta.primary.label}
                </Link>
                <Link to={cta.secondary.to} onClick={() => setOpen(false)} className="rounded-[4px] border border-white/30 px-4 py-3.5 text-center font-semibold text-white">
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
