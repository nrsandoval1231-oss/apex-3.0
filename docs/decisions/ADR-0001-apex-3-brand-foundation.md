# ADR-0001: APEX 3.0 Brand Foundation

Date: 2026-11-05  
Status: Accepted by owner review; updated from the owner-supplied brand kit on 2026-11-06

Supersedes: the earlier forest-green/Cormorant Garamond/Inter application direction and audit text that lists brand values as unresolved

## Decision

- Designer Pools primary accent, APEX Blue: `#078CCC`.
- Concrete Coating division, APEX Gold: `#B58C50`.
- Design & Renovation division, APEX Aqua: `#A6D0D0`.
- Charcoal primary background: `#2B2B2B`; Stone: `#6B6B6B`.
- Light Gray: `#D9D9D9`; Off-white: `#F5F5F5`; White: `#FFFFFF`.
- Headlines, interface labels, and logo-adjacent typography: Montserrat.
- Body, paragraphs, and digital copy: Open Sans.
- Tagline: “APEX GETS IT DONE.”
- Use the geometric lion and APEX Designer Pools division lockup shown in the supplied brand kit. Keep clear space around the artwork and preserve its proportions.

The owner supplied the kit image and explicitly requested its integration. The application uses Designer Pools blue; gold and aqua retain their documented division associations rather than replacing the app accent. Derived surface and text tints support contrast without redefining the brand palette. Existing spacing, radius, and control-height tokens remain valid. Fonts are bundled locally through the corresponding Fontsource packages with sensible sans-serif fallbacks.

## Artwork source and limitation

`apps/web/public/brand/apex-brand-kit.jpg` preserves the owner-supplied sheet. At the owner's direction (2026-11-25), the operational shell matches the public website: it shows the website's header lockup (the original lion and APEX wordmark from `apps/web/public/brand`, rendered white) with the Designer Pools division label, on the website's blue-black ink surfaces. Proposal Studio uses the unchanged original Designer Pools division lockup, recovered from commit `5f03f8b8dab701efa8a4732d20bd5f35372fbf92`, path `website/brand-assets/apex-designer-pools.png`, and retained at `apps/web/public/brand/apex-designer-pools.png`. Its 800 × 228 transparent PNG has SHA-256 `2da2dcea33383e81e00ba10b413615fe9022cf7d4a73a08c4a9b9c47864c6646`; the identical bytes also appear in the initial saved-site commit. The image matches the approved lion/APEX/DESIGNER POOLS lockup and is framed with charcoal so the original white division lettering remains visible. Preserve its original proportions and artwork. The prior proposal brand-sheet crop is superseded by renderer `apex-proposal-vector-v2-original-logo`; retained earlier proposal artifacts are not rewritten. A vector division asset remains desirable for larger-format print. The earlier aqua legacy parent logo is not used as the Designer Pools identity.

## Consequences

`packages/ui/tokens.css` owns the kit palette and font-family tokens. Dark operational surfaces, semantic status colors, visible focus, accessible contrast, and responsive navigation remain requirements. The historical blueprint's forest-green and serif references are superseded by this decision.
