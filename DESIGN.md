# BandPulse — Design System

> **How to use this file.** Read this before writing or changing any UI.
> When building a specific screen, first check `design-system/pages/[page-name].md`.
> If that file exists, its rules **override** this file. If not, follow this file strictly.
>
> **Merged from** `design-system/bandmetronome/MASTER.md` (project rules, token
> naming, component specs, anti-patterns) and the Spotify-inspired design brief
> (visual language). This file supersedes both.

**Project:** BandPulse / BandMetronome
**Category:** Music tool — offline-first collaborative band metronome
**Tokened in:** `src/styles.css` → `:root` (dark), `html[data-theme='light']`,
`:root[data-accent='…']`. `design-system/bandmetronome/tokens.json` mirrors it.

---

## 1. Visual Theme & Atmosphere

A dark performance console that disappears behind the music. Surfaces are shades of
near-black, so the only true colour in the room is the tempo: the green accent and the
beat lamps. Nothing decorative competes with the number the drummer is reading from
across a stage.

The reference is Spotify's player: **charcoal theatre, one green accent, pill and circle
geometry, heavy soft shadows**. It is not a clone. Keep the app's own bones — the circular
tempo dial, the beat bar, the uppercase micro-labels, the native app frame — and apply
Spotify's surface language on top.

**Key characteristics**

- Near-black stage (`#121212`) with `#181818` cards and `#1f1f1f` interactive surfaces
- One brand accent (Spotify Green `#1ed760`), always functional: play, active, live, focus
- Pill buttons (999px) and circular controls (50%) — touch-first, thumb-sized
- Uppercase micro-labels at 9–10px with `0.1em–0.14em` tracking, `#b3b3b3`/`#8f8f8f`
- Deep, soft shadows on anything that floats (`rgba(0,0,0,0.5) 0 8px 24px`)
- Content, not chrome, owns colour. No gradients, no glows, no second accent.
- Motion is short and physical: 150–250ms, `ease`, translate ≤ 2px

**Mood words:** after-dark, tactile, stage-ready, quiet, precise, confident.

---

## 2. Color

### Dark (default) — tokens and roles

| Role | Hex | CSS variable |
|------|-----|--------------|
| Background | `#121212` | `--bg` |
| Elevated / cards | `#181818` | `--bg-elevated`, `--panel` |
| Interactive surface | `#1f1f1f` | `--panel-2`, `--hover`, `--input-bg` |
| Border | `#2a2a2a` | `--line` |
| Border (soft) | `#212121` | `--line-soft` |
| Border (hover) | `#4d4d4d` | `--border-hover` |
| Text | `#ffffff` | `--text` |
| Muted text | `#b3b3b3` | `--muted` |
| Faint text | `#8f8f8f` | `--muted-2` |
| Accent / CTA | `#1ed760` | `--accent` |
| On accent | `#000000` | `--on-accent` |
| Warning | `#ffa42b` | `--amber` |
| Info | `#539df5` | `--blue` |
| Destructive | `#f3727f` | `--danger` |
| Beat lamp (idle) | `#4d4d4d` | `--beat-dot` |
| Scrollbar | `#3e3e3e` | `--scrollbar` |

### Light — `html[data-theme='light']`

| Role | Hex | Notes |
|------|-----|-------|
| Background | `#ffffff` | |
| Card | `#f6f6f6` | |
| Interactive | `#eeeeee` | |
| Border | `#e0e0e0` | |
| Text | `#121212` | |
| Muted | `#5f5f5f` | |
| Faint | `#707070` | still ≥ 4.5:1 on `#ffffff` |
| Accent | `#0f7b37` | darkened green so white-on-accent passes AA |
| On accent | `#ffffff` | |
| Warning | `#8a5200` | |
| Info | `#2d5fa8` | |
| Destructive | `#b3261e` | |

### Accent presets — `:root[data-accent='…']`

| id | Label | Dark | Light |
|----|-------|------|-------|
| `green` | Green (default) | `#1ed760` | `#0f7b37` |
| `amber` | Amber | `#ffa42b` | `#8a5200` |
| `sky` | Sky | `#7aa7ff` | `#2d5fa8` |
| `violet` | Violet | `#b48cff` | `#6a4a9e` |
| `rose` | Rose | `#ff8fa8` | `#a83a5a` |
| `cyan` | Cyan | `#5ee0c8` | `#0f6b60` |

Presets only change `--accent` and `--on-accent`. Every derived tint
(`--accent-soft`, `--accent-line`, `--accent-muted-bg`) is a `color-mix` of `--accent`,
so never hardcode a green anywhere.

### Rules

- Accent is **state**, not decoration. If it is green it means play / live / selected / focus.
- Never introduce a second brand colour. Semantic colours (amber/blue/red) are for status only.
- Text contrast ≥ 4.5:1. Muted text is allowed at ≥ 3:1 only for ≥ 18px or uppercase labels.
- No glows. The one permitted shadow-with-colour is the tempo dial pulse ring while playing.

---

## 3. Typography

**Stack (offline-first, no webfont download):**

```css
--font-display: 'Segoe UI Variable Display', 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
--font-body:    'Segoe UI Variable Text', 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
```

Spotify sets SpotifyMixUI (Circular). We substitute the platform UI grotesk because the app
must render identically with no network. Do not add a Google Fonts `<link>` — it breaks the
offline promise and blocks first paint on stage.

**Hierarchy**

| Role | Size | Weight | Tracking | Notes |
|------|------|--------|----------|-------|
| Screen title | `20–24px` | 600 | `-0.02em` | sentence case |
| Hero title | `clamp(38px, 4.8vw, 64px)` | 700 | `-0.03em` | sentence case, one accent word max |
| Section heading | `16–20px` | 600 | `-0.015em` | |
| Card title | `18–20px` | 600 | `-0.015em` | |
| Body | `13–14px` | 400 | `0` | `--muted` for secondary |
| Micro-label | `9–10px` | 600 | `0.1em–0.14em` | UPPERCASE, `--muted-2` |
| Numeric | tabular | 600 | `-0.02em` | `font-variant-numeric: tabular-nums` |
| Tempo digits | `clamp(64px, 18vw, 112px)` | 600 | `-0.04em` | the one oversized element |

Rules

- One accent word per screen, maximum (the trailing dot on "Ready when you are.")
- Uppercase only for micro-labels, chips and pill buttons — never for titles or body
- Never below 9px. Never track body text tight.
- Numbers that change live must use tabular figures so nothing jitters.

---

## 4. Shape, Space, Depth

**Radii**

| Token | Value | Applies to |
|-------|-------|------------|
| `--radius` | `8px` | inputs, cards, sheets, thumbnails |
| `--radius-pill` | `999px` | buttons, chips, segmented controls, search |
| `--radius-round` | `50%` | transport icons, avatars, beat lamps, tempo dial |

Cards are 12–16px. Controls are pill. Anything you can press is either pill or circle.

**Spacing**

| Token | Value | Usage |
|-------|-------|-------|
| `--space-xs` | `4px` | tight gaps, dot spacing |
| `--space-sm` | `8px` | icon gaps, inline |
| `--space-md` | `16px` | screen padding, field padding |
| `--space-lg` | `24px` | card padding, section gaps |
| `--space-xl` | `32px` | large gaps |
| `--space-2xl` | `48px` | section margins |
| `--space-3xl` | `64px` | hero padding |

Screen gutter is `max(16px, safe-area-inset)`. Never let a control touch the gutter edge.

**Shadows**

| Token | Value | Usage |
|-------|-------|-------|
| `--shadow-sm` | `0 1px 2px rgba(0,0,0,0.4)` | subtle lift |
| `--shadow-md` | `0 8px 8px rgba(0,0,0,0.3)` | cards, dropdowns |
| `--shadow-lg` | `0 8px 24px rgba(0,0,0,0.5)` | dialogs, sheets, elevated panels |
| `--shadow-inset` | `inset 0 0 0 1px #7c7c7c` | outlined inputs on dark |

No coloured shadows except the beat pulse.

---

## 5. Components

### Primary button — pill, green, black text

```css
.primary-button {
  min-height: 46px;
  padding: 0 24px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--accent);
  color: var(--on-accent);
  font: 600 13px/1 var(--font-body);
  transition: transform 200ms ease, background-color 200ms ease;
  cursor: pointer;
}
.primary-button:hover {
  background: color-mix(in srgb, var(--accent) 86%, #ffffff);
  transform: translateY(-1px);
}
.primary-button:active { transform: translateY(1px); }
```

### Secondary button — pill, outlined

```css
.secondary-button {
  min-height: 40px;
  padding: 0 20px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--text);
  font: 500 12.5px/1 var(--font-body);
}
.secondary-button:hover {
  border-color: var(--border-hover);
  background: var(--hover);
}
```

### Icon button — circular ghost

36–44px square, `border-radius: 50%`, transparent, `--muted` icon, hover lifts to
`--hover` with a visible ring. Violent actions (delete, stop) use `--danger` on hover only.

### Segmented control — pill shell, pill segments

```css
.segmented { border: 1px solid var(--line); border-radius: 999px; padding: 2px; }
.segmented button { border: 0; border-radius: 999px; }
.segmented button.active { background: var(--accent); color: var(--on-accent); }
```

For 4-up tight controls (subdivision) keep the shell pill and segments pill; never show
dividers — separation comes from the active fill.

### Inputs

`#1f1f1f` fill, no visible border at rest, `border-radius: 8px`, 44px min height, 6–8px
`--accent-soft` ring on focus. Search fields are full pills. Placeholder `--muted-2`.

### Cards

`--panel` fill, 12–16px radius, 1px `--line` border, `--shadow-md`. Hover: border to
`--border-hover` and `translateY(-2px)` with `--shadow-lg` — never scale.

### Chips, pills, status

Uppercase 9–11px, 999px radius, no fill by default. Live/playing = `--accent` text with a
green dot. Resting = `--amber`. Finished = `--blue`. Error = `--danger`.

### Tempo dial

The centrepiece. Survives every restyle. Ring uses `--line`, progress and knob use
`--accent`, digits are the only display-scale type on the screen. When playing, a
`--accent` pulse ring grows on the downbeat. Never put another element inside the ring.

### Bottom dock

Fixed, `--topbar`, hairline top border. Active tab = `--text` label + `--accent` icon.
Inactive = `--muted`. 64px tall + safe-area. Never overlays content: the scroll area gets
`padding-bottom: dock height`.

### Modals & sheets

Overlay `rgba(0,0,0,0.6)` + `backdrop-filter: blur(4px)`. Panel `--panel`, 16px radius,
`--shadow-lg`, max-width 480–560px, entrance `opacity` + `translateY(8px)` 200ms.

### Toasts

Inverted: `--text` background, `--bg` text, pill, bottom-centred above the dock, 2.4s.

---

## 6. Motion

- Duration: 150ms micro (hover, focus), 200ms standard, 250ms enter/exit. Never > 300ms.
- Easing: `ease` for state, `ease-out` for entry.
- Only animate `opacity`, `transform`, `background-color`, `border-color`, `box-shadow`.
- Hover must never shift layout: `translateY(-1px to -2px)` is allowed, `scale()` is not.
- Beat lamps are driven by real audio timing — do not add CSS easing to the beat itself.
- `html[data-reduced-motion='true']` disables all non-essential transitions and the dial pulse.

---

## 7. Layout

- Mobile-first, one centred column, `max-width: 560px` for stage/settings/editor.
- Desktop keeps the same column; the app is a handheld tool, not a dashboard.
- Breakpoints: 375, 768, 1024, 1440. Test phone 390×844 and desktop 1440×900.
- Fixed chrome: header and bottom dock. Only the content area scrolls
  (`overscroll-behavior: contain`, `-webkit-overflow-scrolling: touch`).
- Respect `env(safe-area-inset-*)` on all four edges — this ships inside an Android shell.
- No horizontal scroll, ever. No content hidden behind fixed chrome.

---

## 8. Anti-Patterns

**Do not use**

- Light mode by default
- A second brand colour, gradient fills, neon glows
- Emojis as icons — use the app's `src/ui/icons.tsx` (Lucide-style SVG set)
- Missing `cursor: pointer` on anything clickable
- Layout-shifting hovers or `scale()` on hover
- Text below 4.5:1 contrast (3:1 for ≥18px only)
- Instant state changes — always 150–300ms transitions
- Invisible focus — every control needs a `:focus-visible` ring
- Uppercase titles or uppercase body copy
- Web fonts or any render-blocking network asset
- Bypassing tokens: no raw hex in component CSS

---

## 9. Pre-Delivery Checklist

- [ ] Only token colours used; no stray hex in `styles.css` additions
- [ ] Accent means state — no decorative green
- [ ] Buttons are pill, icon buttons circular, cards 12–16px
- [ ] SVG icons only, from `src/ui/icons.tsx`
- [ ] `cursor: pointer` on all clickable elements
- [ ] Hover/focus transitions 150–300ms, no layout shift
- [ ] Focus-visible ring on every interactive element
- [ ] Contrast ≥ 4.5:1 in both themes (check `--muted-2` on `--bg`)
- [ ] `prefers-reduced-motion` / `data-reduced-motion` respected
- [ ] Verified at 390×844, 768, 1024, 1440
- [ ] No horizontal scroll; nothing behind the dock or header
- [ ] Safe-area insets respected
- [ ] Light theme (`html[data-theme='light']`) still passes all of the above

---

## 10. Implementation Map

| Concern | File |
|---------|------|
| Tokens (dark, light, accents) | `src/styles.css` → top of file |
| Spotify surface layer | `src/styles.css` → "Spotify design layer" section at end |
| Icons | `src/ui/icons.tsx` |
| Theme + accent persistence | `src/core/storage.ts`, `src/core/types.ts` |
| Status-bar / theme-color | `src/App.tsx`, `index.html` |
| Token mirror | `design-system/bandmetronome/tokens.json`, `tokens.css` |
