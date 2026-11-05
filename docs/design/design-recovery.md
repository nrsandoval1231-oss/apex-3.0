# Design and UX Recovery

## Canonical direction and conflicts

APEX 3.0's approved direction is luxury architectural presentation: deep forest green, charcoal, restrained gold, premium typography, deliberate spacing, geometric lion branding, minimal navigation, no persistent left sidebar, and one consistent product experience.

Legacy source does not fully match that direction:

- `apps/apex-os/src/design-tokens.css` defines charcoal `#383838`, gold `#b88f52`, bright gold `#dfbb85`, neutral surfaces, spacing, radii, and a 48px control height. Its comment says the gold was sampled from an official Concrete Coating asset.
- Older `apps/apex-os/src/index.css` and `apps/designer/src/styles.css` use sage and teal accents. Those are historical, not automatic APEX 3.0 tokens.
- `apps/apex-os/src/shell.css` implements a top desktop destination bar and fixed bottom mobile navigation, with overflow tools rather than a persistent left sidebar.
- A canonical geometric-lion source file and exact deep-forest-green value were not established by the inspected source. No replacements were invented.

## Integrated assets

`packages/ui/tokens.css` carries forward only sourced APEX 2.0 charcoal/gold/neutral, spacing, radius, control-height, focus, and shell-width values. Compatibility aliases such as `--sage` were deliberately excluded to avoid reintroducing a conflicting brand name. Forest green, font files, and lion artwork remain explicit owner-approval gates.

## Interaction concepts worth preserving

| Source | Concept | APEX 3.0 decision |
|---|---|---|
| `apps/apex-os/src/shell.css` | Top-level destinations, responsive bottom navigation, quick action, skip link, visible focus | **ADAPT** navigation behavior after information architecture is approved; no persistent sidebar |
| `apps/apex-os/src/index.css` | “Plan sheet in the dark”: hairline rules, title blocks, tabular money/measurements, full-width operational rows | **ADAPT** for dense field/office views; avoid making every screen a card grid |
| Today / project workspace | Reason-first actions, blockers, overdue state, no false all-clear | **ADAPT** operational hierarchy and truthful empty/error states |
| Designer plan/section | Linked geometry editing, blockers before export, advanced assumptions separated | **REBUILD** around new domain contracts; preserve progressive disclosure |
| Estimate / Proposal Preview | Source-pinned quantities, structured blockers, printable customer proposal | **ADAPT** workflow; rebuild accessible Next.js views |
| Calendar / mobile photos | Persistent state, recoverable upload, protected gallery, safe-area support | **REFERENCE** for later construction slice; no code imported now |
| Website | Cinematic luxury imagery and vertical-specific content | **REFERENCE** marketing only; do not let public-site motion overwhelm operations UX |

## APEX 3.0 UX architecture

Primary destinations: **Today · Opportunities · Projects · Calendar · More**. More contains Estimates/Design, Customers, History, Vendors, Finance, Warranty, and Administration only as those capabilities ship. Desktop uses a compact top bar; mobile uses bottom navigation for the five primary destinations. Contextual tabs belong inside a record, not in a global sidebar.

Role changes the available actions, not the underlying product identity. Owner/office sees financial and approval controls; sales sees discovery/pipeline/presentation; estimator sees design/pricing; field sees assignments, phases, evidence, and crew-days without margins/commissions/customer financials; customer receives a separate narrow projection.

## Design requirements

- Use semantic tokens for surfaces, text, border, action, focus, success, warning, and danger; do not apply raw brand colors ad hoc.
- Minimum 44–48px touch targets, visible keyboard focus, skip navigation, responsive tables/rows, safe-area padding, reduced-motion support, and accessible contrast.
- Money and measurements use tabular numerals and explicit units. Never truncate blockers or reasons.
- Loading, empty, partial, stale, unauthorized, and failed states must be truthful. Unknown finance is “unknown,” not zero.
- Customer-facing proposal/contract documents may use a light architectural paper treatment while operations remain consistent with the approved dark/luxury system.
- Motion clarifies hierarchy and state only. No cinematic scroll effects in critical workflows.

## Unresolved owner decisions

1. Exact forest-green color and semantic usage.
2. Canonical geometric-lion vector/PNG and clear-space/minimum-size rules.
3. Licensed display/body/mono fonts and fallback stacks.
4. Light vs dark default for office workflows and customer portal.
5. Final navigation labels and which roles see Finance/Warranty at launch.
