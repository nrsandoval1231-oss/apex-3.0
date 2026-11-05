# ADR-0001: APEX 3.0 Brand Foundation

Date: 2026-11-05  
Status: Accepted by owner review  
Supersedes: earlier audit text that lists the forest-green value and typography as unresolved

## Decision

- Deep forest green: `#173F35`.
- Charcoal: `#383838`.
- Restrained gold: `#B88F52`.
- Display typography: Cormorant Garamond with an appropriate serif fallback.
- Body/interface typography: Inter with system sans-serif fallbacks.
- Commission a geometric lion brand asset consistent with the luxury architectural direction.

The existing recovered neutral, spacing, radius and control-height tokens remain valid. Font files are not vendored by this decision; implementation must use properly licensed font delivery and sensible fallbacks.

## Geometric lion acceptance gate

“Commission geometric lion” does not mean an approved production asset already exists. Before brand implementation, the owner must approve delivered vector artwork, clear-space and minimum-size rules, and monochrome/reversed variants. No substitute lion was generated or imported.

## Consequences

`packages/ui/tokens.css` may now define the approved forest color and font-family tokens. Dark operational surfaces, light architectural customer documents, semantic color use and accessibility requirements remain as specified in the blueprint.
