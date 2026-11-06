import { Link } from "react-router-dom";
import { nav, site, cta } from "../data/site";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer className="on-dark bg-ink-deep text-white">
      <div className="mx-auto max-w-7xl px-5 sm:px-8 py-16">
        <div className="grid gap-12 md:grid-cols-12">
          <div className="md:col-span-4">
            <Logo dark />
            <p className="mt-5 text-white/70 leading-relaxed max-w-xs">
              {site.tagline}
              <br />
              {site.promise}
            </p>
            <p className="mt-5 text-sm text-white/50">
              {site.address.street}
              <br />
              {site.address.city}, {site.address.state} {site.address.zip}
            </p>
          </div>

          <nav aria-label="Footer" className="md:col-span-2">
            <h2 className="text-sm font-bold uppercase tracking-[0.15em] text-mint mb-4">Explore</h2>
            <ul className="space-y-2.5 text-white/75">
              {nav.map((n) => (
                <li key={n.to}>
                  <Link className="hover:text-mint transition-colors" to={n.to}>
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="md:col-span-3">
            <h2 className="text-sm font-bold uppercase tracking-[0.15em] text-mint mb-4">Pool Design</h2>
            <ul className="space-y-2.5 text-white/75">
              <li><Link className="hover:text-mint transition-colors" to="/pools/concrete">Concrete Pools</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/pools/fiberglass">Fiberglass Pools</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/pools/renovations">Pool Renovations</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/pools/outdoor-living">Outdoor Living</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/planner">Design Your Backyard</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <h2 className="text-sm font-bold uppercase tracking-[0.15em] text-mint mb-4">Start</h2>
            <ul className="space-y-2.5 text-white/75">
              <li>
                <a href={site.phoneHref} className="hover:text-mint transition-colors font-semibold">
                  {site.phone}
                </a>
              </li>
              <li>
                <a href={`mailto:${site.email}`} className="hover:text-mint transition-colors">
                  {site.email}
                </a>
              </li>
              <li><Link className="hover:text-mint transition-colors" to={cta.secondary.to}>{cta.secondary.label}</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/service-areas/lubbock">Lubbock</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/service-areas/wolfforth">Wolfforth</Link></li>
              <li><Link className="hover:text-mint transition-colors" to="/service-areas/shallowater">Shallowater</Link></li>
            </ul>
          </div>
        </div>

        <hr className="rule my-10" />
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-sm text-white/50">
          <p>
            © {new Date().getFullYear()} {site.legalName}. A division of {site.parentBrand}. Prototype website — content
            marked as placeholder is illustrative.
          </p>
          <p className="flex gap-5">
            <Link className="hover:text-mint transition-colors" to="/privacy">Privacy</Link>
            <Link className="hover:text-mint transition-colors" to="/accessibility">Accessibility</Link>
          </p>
        </div>
      </div>
    </footer>
  );
}
