# Quiet instrument UI — approved reference

This folder is the visual reference for the approved BandPulse redesign. The design was
previewed against the real app with a candidate stylesheet, then ported into
`src/styles.css`.

- `index.html` — before/after walkthrough with the approved screens.
- `proposal.css` — the preview stylesheet (not loaded by the app; kept for reference).
- `shots/` — preview screenshots with the stylesheet injected.
- `ported/` — the same captures from the shipped stylesheet, for comparison.
- `scripts/proposal-shots.mjs` (repo root) — capture script. Run `node scripts/proposal-shots.mjs`
  against the dev server, or set `NO_INJECT=1` and `SHOT_DIR=<dir>` to capture the
  shipped build.

Design rules of thumb:

1. Neutral graphite surfaces; no gradients, glows or coloured shadows.
2. Lime is a signal colour (live state, active beat, focus), never a fill for primary actions.
3. Sentence case; tabular numbers for tempo.
4. Group with hairlines and spacing before adding cards.
5. White primary actions in dark theme, black in light theme.
