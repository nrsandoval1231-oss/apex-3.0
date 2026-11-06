# Apex Designer Pools — Website Prototype

Premium, editorial, conversion-focused website for Apex Designer Pools (a division of Apex — "Anything Construction. Apex Gets It Done."), serving Lubbock, Wolfforth, Shallowater, and the South Plains.

**Creative promise:** "Your backyard, before it exists."

## Stack

- React 18 + TypeScript + Vite
- Tailwind CSS v4 (brand tokens in `src/index.css` `@theme`)
- React Router v6 (SPA)
- Bebas Neue + Barlow via `@fontsource` (self-hosted, matching apexgetsitdone.com)
- No backend — see "Prototype data handling" below

## Commands

```bash
npm install
npm run dev      # local dev
npm run build    # type-check + production build to dist/
npm run preview  # serve the production build
```

## Brand system (from apexgetsitdone.com)

| Token | Value | Use |
|---|---|---|
| `--color-ink` | `#212934` | Apex charcoal — text, dark sections |
| `--color-ink-deep` | `#171d24` | Immersive hero/story sections (derived) |
| `--color-apex` | `#a1ccca` | Owner reference mint — primary CTA/accent |
| `--color-mint` | `#a1ccca` | Soft mint — accents on dark |
| `--color-canvas` | `#f8f9fa` | Light reading background |
| `--color-limestone` | `#e2e2e2` | Borders/dividers |

Display font: Bebas Neue. Body/UI: Barlow. The supplied full Apex wordmark is used from `public/media/apex-logo-supplied.png`; the separate lion mark remains available as inline SVG in `src/components/Logo.tsx` and as the original `public/media/apex-lion.png` asset.

## Replacing content

All replaceable content lives in `src/data/` — components contain no business copy:

| File | Contents |
|---|---|
| `site.ts` | Business info, phone/email/address, nav, CTAs, proof-strip values (`placeholder: true` marks unverified claims), canonical URL |
| `projects.ts` | Six case studies: briefs, challenges, materials, dimensions, prototype investment bands, galleries, filters |
| `articles.ts` | Learning-center articles (full body copy) |
| `locations.ts` | Service-area pages (Lubbock, Wolfforth, Shallowater) — add an entry, get a route |
| `company.ts` | Team (placeholder profiles), testimonials (prototype-labeled), process steps, craftsmanship, regional note |
| `pricing.ts` | Investment tiers, cost factors, financing copy, pricing FAQs |
| `planner.ts` | Every planner option, label, and the prototype range logic |
| `poolTypes.ts` | Concrete / fiberglass / renovation / outdoor-living approach pages |

Before launch, replace: proof-strip numbers flagged `placeholder: true`, prototype testimonials, placeholder team profiles, address/hours/email, and all imagery (see below).

## Imagery

All photography in `public/media/` is AI-generated prototype imagery (Higgsfield), prompted for West Texas architecture. Replace with real Apex project photography file-for-file — filenames are stable and referenced only from `src/data/`. Regenerate with `bash scripts/gen-images.sh` (requires the Higgsfield CLI).

## Prototype data handling (important)

- **Planner** (`/planner`): selections persist to `localStorage` only. The concept card is generated client-side. **Nothing is transmitted to a server.**
- **Contact form** (`/contact`): validates and stores the request in `localStorage`, then routes to `/thank-you`. The scheduling grid records a *preference*, not a confirmed appointment. A honeypot field is in place for spam protection.
- **Photos uploads**: file pickers are UI-only; files never leave the device.

### Connecting a real backend

1. Point the planner/contact submit handlers at your CRM endpoint (HubSpot, etc.) or a form service.
2. Replace the scheduling grid with your scheduler (Calendly, HubSpot meetings) embed.
3. Remove the "prototype stores locally" notices in `Contact.tsx`, `Planner.tsx`, `ThankYou.tsx`, and `Privacy.tsx`.

## SEO & schema

- Per-route title/meta/OG/canonical via `src/lib/seo.tsx`
- JSON-LD: LocalBusiness (site-wide home), Service (pool type pages), Article (insights), FAQPage (pricing + service areas), BreadcrumbList (detail pages)
- `public/sitemap.xml` + `public/robots.txt` included
- Deliberately **no** Review/AggregateRating schema (no verified reviews yet)

## Deployment note (SPA)

This is a single-page app. On static hosting, add a rewrite so all paths serve `index.html` (e.g. Netlify `_redirects`: `/* /index.html 200`, or Vercel `rewrites`). If you later want static prerendering per route for maximal SEO, the route/data structure is ready for an SSG pass (e.g. vite-plugin-prerender).

## Accessibility

Skip link, semantic headings, labeled controls, focus-visible rings, keyboard/touch before-after slider, `prefers-reduced-motion` support throughout, AA contrast targets, aria-live form errors. Statement at `/accessibility`.

## Saved progress — November 5, 2026

Local checkpoint on `master`, based on `a939090`:

- Shared header/footer logo uses `public/media/apex-logo-approved.png`, the owner's final supplied image copied unchanged (308 × 82). Preserve its mint panels, charcoal outlines, and white lion. No inversion, recoloring, or background removal. Responsive width is 160px mobile, 176px small screens, and 192px desktop. Earlier supplied/transparent files are retained as unused source iterations.
- Primary buttons and accents use owner-reference mint `#A1CCCA`; bright green was replaced. Dark mint `#37635F` is a derived shade for readable links and hover states.
- Source palette verified against https://apexgetsitdone.com/snapshot/snapshot.css: off-white `#F8F9FA`, limestone `#E2E2E2`, mint `#A1CCCA`, charcoal `#383838`, slate `#212934`, and deep charcoal `#1C1C1C`.
- Reveal content is visible by default, with earlier triggering, no stagger delay, subtle 8px movement over 280ms, reduced-motion support, and an absent-observer fallback.
- Mobile hero has smaller type and tighter spacing; both action buttons fit the inspected phone viewport. Homepage explanations are shorter; prototype pricing and testimonial disclosures remain.

Verification: TypeScript/Vite build and `git diff --check` passed. Desktop/mobile layouts were inspected in the browser. Independent review covered the main homepage/reveal implementation; the subsequent bounded logo and palette corrections were checked directly and rebuilt.

This checkpoint is saved locally in Git. Nothing has been pushed or deployed. Prototype imagery, claims, testimonials, address, and backend integration still require launch review. Next action: review the current local experience, then replace or verify prototype content before publication.

## Cloudflare review preview

Shareable URL: https://apex-3-website-preview.nicksandoval201121.workers.dev/

This is a standalone static-asset Worker, separate from Apex production and the operating-system app. Build from `website/` with `npm ci` and `npm run build`, then deploy from the repository root with `wrangler deploy --config website/wrangler.jsonc` using an authorized Cloudflare session. No credentials are tracked. The configuration targets only `apex-3-website-preview` and supports direct SPA routes.

`public/_headers` sends `X-Robots-Tag: noindex, nofollow, noarchive` on this prototype. Remove or revise that policy only for an approved public launch. The preview is publicly accessible by URL; noindex is not access control. Prototype content and local-only form handling remain unchanged.

Verified November 5, 2026: production build; public HTTPS homepage; planner and project direct routes; exact approved logo asset; noindex headers; rendered homepage in the browser. Deployment version: `5e7ff425-d1d1-4f91-9eb5-c753300737b8`.
