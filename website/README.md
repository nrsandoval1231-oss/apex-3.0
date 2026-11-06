# Apex Designer Pools — Website Prototype

Premium, editorial, conversion-focused website for Apex Designer Pools (a division of Apex — "Anything Construction. Apex Gets It Done."), serving Lubbock, Wolfforth, Shallowater, and the South Plains.

**Creative promise:** "Your backyard, before it exists."

## Stack

- React 18 + TypeScript + Vite
- Tailwind CSS v4 (brand tokens in `src/index.css` `@theme`)
- React Router v6 (SPA)
- GSAP core + ScrollTrigger for the single desktop Water / Shade / Gathering chapter sequence; mobile and reduced motion use stacked, static panels.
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

Display font: Bebas Neue. Body/UI: Barlow. Every brand placement, including the About page and favicon, uses the unchanged approved wordmark at `public/media/apex-logo-approved.png` through `src/components/Logo.tsx` or a direct asset reference. Preserve its mint panels, charcoal outlines, and white lion.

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
| `poolTypes.ts` | Concrete / renovation / outdoor-living approach pages |
| `outdoorStory.ts` | Water / Shade / Gathering chapter copy and owner-approved concept-image references; separate studies, not one completed project |

Before launch, replace: proof-strip numbers flagged `placeholder: true`, prototype testimonials, placeholder team profiles, address/hours/email, and all imagery (see below).

## Imagery

Photography in `public/media/` is AI-generated prototype imagery, not completed Apex project evidence. The `living-backyard-hero*.webp` images derive from the owner's approved twilight mockup: OpenAI's built-in image editor removed the embedded logo, navigation, headline, buttons, and scroll cue while preserving the architectural composition. The source edit is 1672 × 941; WebP exports are 1672px and 1280px wide. The approved logo remains a separate, unchanged asset. Other concept imagery was generated with Higgsfield for West Texas architecture. Replace concepts with rights-approved Apex photography before launch. The historical `scripts/gen-images.sh` requires the Higgsfield CLI; it does not reproduce the edited hero.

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

- Shared header/footer logo uses `public/media/apex-logo-approved.png`, the owner's final supplied image copied unchanged (308 × 82). Preserve its mint panels, charcoal outlines, and white lion. No inversion, recoloring, or background removal. Responsive width is 160px mobile, 176px small screens, and 192px desktop. The older supplied/transparent files have since been removed from public assets to prevent reuse.
- Primary buttons and accents use owner-reference mint `#A1CCCA`; bright green was replaced. Dark mint `#37635F` is a derived shade for readable links and hover states.
- Source palette verified against https://apexgetsitdone.com/snapshot/snapshot.css: off-white `#F8F9FA`, limestone `#E2E2E2`, mint `#A1CCCA`, charcoal `#383838`, slate `#212934`, and deep charcoal `#1C1C1C`.
- Reveal content is visible by default, with earlier triggering, no stagger delay, subtle 8px movement over 280ms, reduced-motion support, and an absent-observer fallback.
- Mobile hero has smaller type and tighter spacing; both action buttons fit the inspected phone viewport. Homepage explanations are shorter; prototype pricing and testimonial disclosures remain.

Verification: TypeScript/Vite build and `git diff --check` passed. Desktop/mobile layouts were inspected in the browser. Independent review covered the main homepage/reveal implementation; the subsequent bounded logo and palette corrections were checked directly and rebuilt.

The website checkpoint has been pushed to GitHub and deployed to the review preview below. Prototype imagery, claims, testimonials, address, and backend integration still require launch review. Next action: review the current local experience, then replace or verify prototype content before publication.

## Cloudflare review preview

Shareable URL: https://apex-3-website-preview.nicksandoval201121.workers.dev/

This is a standalone static-asset Worker, separate from Apex production and the operating-system app. Build from `website/` with `npm ci` and `npm run build`, then deploy from the repository root with `wrangler deploy --config website/wrangler.jsonc` using an authorized Cloudflare session. No credentials are tracked. The configuration targets only `apex-3-website-preview` and supports direct SPA routes.

`public/_headers` sends `X-Robots-Tag: noindex, nofollow, noarchive` on this prototype. Remove or revise that policy only for an approved public launch. The preview is publicly accessible by URL; noindex is not access control. Prototype content and local-only form handling remain unchanged.

Verified November 5, 2026: production build; public HTTPS homepage; planner and project direct routes; exact approved logo asset; noindex headers; rendered homepage in the browser. Deployment version: `5e7ff425-d1d1-4f91-9eb5-c753300737b8`.

## Approved cinematic hero concept — November 5, 2026

Owner approved: “They’ll remember these summers.” The emotional story follows one fictional family through a summer day: anticipation, trust, belonging, and closeness. This is AI concept imagery, not actual Apex customers or completed-project evidence. Preserve the approved logo and mint palette.

Proposed page headline: “They’ll remember these summers.” Supporting line: “Custom pools and outdoor living, designed around your family.” Primary action: “Design My Backyard.” Keep headline/action available immediately; no embedded text in video. Plan for silent autoplay, optional sound, mobile framing, a reduced-motion/slow-connection still, and a final held dusk composition. These hero changes are approved in concept but NOT implemented or deployed.

Approved 20-second storyboard:

| Time | Shot |
| --- | --- |
| 0–3s | Morning light ripples across water; child pauses at low pool edge; parent waits close in shallow water. |
| 3–6s | Child makes a small feet-first jump into the parent’s waiting hands; splash and laughter. |
| 6–10s | Delighted child safely held by parent; older sibling smiles; intimate water-level details. |
| 10–14s | Late-afternoon patio gathering; grandparent passes watermelon; family connected, children supervised. |
| 14–17s | Dusk: parent wraps child in a towel; child rests their head on the parent’s shoulder. |
| 17–20s | Wider view of the same family beside the illuminated pool; warm house light; hold the final composition. |

Setting: believable West Texas backyard, limestone coping, rectangular custom pool, warm brick home, shaded patio, native grasses. Natural skin tones, blue water, candid gestures, gentle camera movement; no exaggerated color grade. Maintain family identities and pool geography. No running on wet decks, diving, unattended children, or peril.

### ElevenLabs attempt and resume details

ElevenLabs flow: https://elevenlabs.io/app/flows/W0OncnLAX1WhjPo0rhe2

Flow ID: `W0OncnLAX1WhjPo0rhe2`. Configured node: `G6KITO0I1oUIH4IViLQa`, labeled “Apex — They'll remember these summers — preliminary 15s”. Seedance 2.5 was unavailable in the connected region. The available MiniMax H3 node was configured for a condensed first cut: `duration_secs: 15`, `resolution: 768p`, `aspect_ratio: 16:9`. Timing: 0–2s anticipation; 2–5s jump/catch; 5–7s reaction; 7–10s gathering; 10–13s towel embrace; 13–15s held wide shot. This shorter cut was proposed as a preliminary treatment, not a completed 20-second film.

The generation request was rejected for insufficient quota: 911 credits available versus 5,453 required (estimate approximately USD 0.99). NO VIDEO WAS GENERATED. No film has been installed in the website. The existing preview remains unchanged. Owner requested saving progress instead of further generation; do not buy credits or initiate another paid render without renewed direction.

Prompt saved on that node: create a photoreal cinematic family-memory montage with one consistent fictional multigenerational family and location; use the timed shots above; natural pool ambience and restrained warm instrumental music if supported, no narration or dialogue; no text, logos, captions, or watermarks in footage. Younger child wears age-appropriate swimwear and a flotation vest, with parent close and ready for the small jump. Prioritize credible anatomy and affectionate gestures over spectacle. Keep key faces center-right and the left side calm for a later website headline overlay.

Next action when generation is authorized again: inspect the saved node and current quota, obtain a fresh estimate, then render once. Review character consistency, physical interactions, and shot timing before any hero integration. Do not treat queued generation as completed media.

## Locked homepage creative direction — November 6, 2026

The owner superseded the earlier family-film-first hero plan. The active homepage direction is an architectural dusk backyard hero followed by an emotional memory/story section and then detailed craftsmanship imagery. The previous storyboard and failed ElevenLabs attempt above remain historical context, not an active production instruction.

- **Hero headline:** “Build the backyard. Create the memories.”
- **Hero supporting copy:** “Thoughtfully designed pools and outdoor living spaces for the moments that matter most.”
- **Primary CTA:** “Design My Backyard.”
- **Hero visual:** Cinematic, believable West Texas custom backyard pool at dusk; warm brick residence, limestone, warm patio lighting, natural pool reflections. Aspirational and family-centered without requiring actors. Preserve immediate visible copy and responsive legibility.
- **Second section headline:** “Someday, they'll call these the good old days.”
- **Second section copy:** “The first cannonball. The summer birthdays. The evenings nobody wanted to end. The best moments aren't planned. They're lived. And they start right here.”
- **Second section visual:** Wide backyard scene with subtle evidence of family life (towels, pool toys, dinner table); avoid showing fabricated customers as real projects.
- **Craftsmanship transition:** Water, stone, precise coping and architectural details; supporting concept: “Beautifully designed. Built for a lifetime.”
- **Page narrative:** The dream → The memories → The craftsmanship → The invitation to build.

Keep the approved owner-supplied logo asset unchanged, including mint panels, charcoal outlines and white lion, and retain mint #A1CCCA and existing brand typography/navigation. Concept imagery must not be represented as actual Apex customer projects. No paid media generation, implementation, or deployment is authorized merely by this creative lock.
