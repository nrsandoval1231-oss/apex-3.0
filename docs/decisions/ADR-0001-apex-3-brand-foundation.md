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

`apps/web/public/brand/apex-brand-kit.jpg` preserves the owner-supplied sheet. The application displays the Designer Pools lockup directly from that raster source, without inventing or generating replacement artwork. A standalone original vector/high-resolution division logo remains desirable for sharper large-format and print use. The earlier aqua legacy logo is not used as the Designer Pools identity.

## Consequences

`packages/ui/tokens.css` owns the kit palette and font-family tokens. Dark operational surfaces, semantic status colors, visible focus, accessible contrast, and responsive navigation remain requirements. The historical blueprint's forest-green and serif references are superseded by this decision.
