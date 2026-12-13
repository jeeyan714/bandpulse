# Design System — superseded

This folder no longer holds the design system.

The BandPulse design system was merged with the Spotify-inspired design brief into a
single file at the project root:

- **[`/DESIGN.md`](../../DESIGN.md)** — the source of truth.

Page-level overrides still work the same way: before building a screen, check
`design-system/pages/[page-name].md`. If it exists, its rules override the master file.

Token mirrors live next to this file:

- `tokens.json` — W3C Design Tokens JSON
- `tokens.css` — `:root` custom properties in the generic `--color-*` naming

The app itself consumes tokens from `src/styles.css` (`:root`) and the
"Spotify design layer" section at the end of that file.
