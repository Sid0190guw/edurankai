# EduRankAI design system

This is the system the rebuilt pages use: the homepage, research, the AI model programme, EVS, about, announcements, search, image credits, accessibility, and every HEI and SAMARTH page. It lives in `src/styles/editorial.css` and is scoped under `.ed`, so nothing leaks into pages that have not been rebuilt yet. `docs/route-register.md` lists which pages are which.

## Principles

1. **A light paper ground, ink type and one signal colour.** Dark is used at most once per page, as a single band (`.ed-band-night`). No black-and-brown pages.
2. **Hairlines, not boxes.** Content is separated by 1px rules and space. Cards are rare; white cards on paper are used for records and forms.
3. **Figures, not decoration.** Every illustration is computed from real data or real structure (see Figures). There are no stock photographs on division pages, no outlined or stroked display type, and no emojis. Icons are inline monochrome SVG.
4. **Say what exists.** Status words are literal: published, announced, in development, planned, objective. Nothing is drawn in place of missing data. An empty state says why it is empty, and a failed read says it failed; it is never shown as zero.
5. **Divisions have their own header and footer.** SAMARTH, SAMARTH X and HEI use the division header and footer, with the EduRankAI family one click away under Menu.

## Tokens

Defined on `.ed`:

| Token | Value | Use |
|---|---|---|
| `--ed-paper` | `#f7f6f2` | page ground |
| `--ed-paper2` | `#eeece5` | bands, empty states |
| `--ed-card` | `#ffffff` | records, forms, white bands |
| `--ed-ink` | `#121211` | text, buttons, rules |
| `--ed-ink2`, `--ed-soft`, `--ed-mute` | `#282724`, `#4c4943`, `#67635b` | secondary text, by importance |
| `--ed-line`, `--ed-line2` | ink at 12% and 24% | hairlines, input borders |
| `--ed-signal` | `#ff4f00` | marks, dots, figure highlights. Never text, never a surface. |
| `--ed-signal-text` | `#b23c08` | the signal colour as text (5.9:1 on white) |
| `--ed-fig-a`, `--ed-fig-b`, `--ed-fig-n` | `#d9480f`, `#1d4e89`, `#8a857b` | two classes and a neutral in figures; legible in greyscale |
| `--ed-serif` | Fraunces | display and headings |
| `--ed-sans` | Geist | body |
| `--ed-mono` | Geist Mono | identifiers, codes, figures |
| `--ed-gutter`, `--ed-section` | fluid | page margins and section rhythm |

Panel tints, used for the three-panel opening (`.ed-tint-sage`, `.ed-tint-sand`, `.ed-tint-mist`): sage `#e2eae5` with ink `#2c5a4d`, sand `#ebe6dc` with `#6b5236`, mist `#e0e7ee` with `#27506f`.

**Older pages.** Pages not yet rebuilt use the Tailwind palette in `tailwind.config.mjs`. Its `burn` orange was darkened from `#FF4F00` to `#BF3D00` so that text and white button labels pass WCAG AA. Inside the HEI frame, the older utility classes are mapped onto these tokens (see `src/components/hei/HeiShell.astro`).

## Type

| Class | Use |
|---|---|
| `.ed-display` | the one headline on a division front page |
| `.ed-h1` | page title |
| `.ed-h2`, `.ed-h3`, `.ed-h4` | section, item, minor headings |
| `.ed-kicker` | the line above a page title (signal-text) |
| `.ed-label` | the small label above a section heading |
| `.ed-dek` | the standfirst under a title |
| `.ed-p`, `.ed-small` | body text, notes |
| `.ed-statement` | one serif sentence that sums up a section |
| `.ed-mono`, `.ed-num` | codes and figures |

Write in sentence case. Headings are short and say something. Kickers and labels are a few words.

## Layout

| Class | Use |
|---|---|
| `.ed-wrap` | page width (1320px) with gutters; `.ed-narrow` for reading width (780px) |
| `.ed-section` | vertical rhythm for a section |
| `.ed-band`, `.ed-band-white`, `.ed-band-night` | alternate a section's ground |
| `.ed-split` | label and heading on the left, content on the right |
| `.ed-head-row` | a section heading row |
| `.ed-grid12` | a 12-column grid |
| `.ed-crumbs` | breadcrumbs |

## Components

**Panels** (`.ed-panels`, `.ed-panel`, `.ed-panel-art`, `.ed-panel-k`, `.ed-panel-h`, `.ed-panel-p`). Three tinted panels under a page's opening, each with a computed figure, a kicker, a heading and a line of text. This is the layout study shared by every division front page.

**Index** (`.ed-index`, `.ed-index-row`, `.ed-index-name`, `.ed-index-body`, `.ed-index-meta`). A list of destinations or items in large serif names. A row is a link when it leads somewhere.

**Ledger** (`.ed-ledger`). A definition list of facts: label on the left, value on the right. Use it for "what exists today" and for summaries of a record.

**Question list** (`.ed-qlist`, `.q-area`, `.q-text`, `.q-note`). An area or label on the left, text on the right. `.cols` puts it in two columns.

**Status** (`.ed-status`, with `.demonstrated`, `.investigating`, `.objective` or `.announced`). A word with a marker, for the state of a capability or a commitment.

**Buttons and links.**
- `.ed-btn` is the ink pill (at least 46px tall). Variants: `.ghost` (outlined), `.light` and `.ghost-light` (for the night band), and `.sm`.
- `.ed-cta` holds a row of buttons.
- `.ed-link` is an underlined link with an arrow.
- Links inside running text are underlined ink.
- Focus is a 2px signal outline, offset 3px.

**Division header and footer** (`src/components/division/`).
- `DivisionHeader` takes:
  - a brand and strap
  - primary links (shown from 1100px)
  - Explore groups
  - a call to action
- Explore and Menu are native `<details>` panels, so they work without a script. Escape closes a panel and returns focus to its button, opening one panel closes the other, and a click outside closes both.
- "Skip the menu" is the first link.
- The current link is the longest one that matches the path. A link to a section of a page (`/hei#ranking`) counts as current only on that page.
- `DivisionFooter` takes:
  - the division's statement
  - link groups
  - a contact
  - a line saying the division is part of EduRankAI

**Shells.** `SamarthShell` (SAMARTH and SAMARTH X) and `HeiShell` (HEI) render `BaseLayout` with the EduRankAI nav and footer turned off, then add the division header and footer.

## Figures

Every figure is an SVG computed at render time from the data it shows, in `src/components/figures/`:

| Figure | Shows |
|---|---|
| `SectorFan` | SAMARTH's sectors fanning out to their industries (from the catalogue) |
| `CapabilityGraph` | SAMARTH capability groups and the links between related capabilities |
| `ConsultationPath` | a tangled question resolving into the consultation steps |
| `VentureFigures` | SAMARTH X: teams forming around centres, polygons approaching a circle, a branching tree |
| `HeiFigures` | HEI: the directory by first letter (empty letters stay empty), and four comparison axes with nothing yet assessed |
| `HeiFramework` | HEI's four areas around the student |
| `PracticeWheel` | SAMARTH's consulting positions: one spoke per practice, with the Associate and Principal grades along it (from the position catalogue) |
| `RecordCover`, `RecordArt` | covers for official records |
| `LearningField`, `MadhavaSeries`, `OptimiserPaths` | research figures |

The rules for a new figure:
- Use real input.
- Use stroke widths that read at panel size: 2.4 to 3.2px lines and 6 to 18px nodes.
- Use the figure palette.
- Give it a caption.
- Any draw-on animation must stop under `prefers-reduced-motion`.
- Do not combine `pathLength` dash animation with `vector-effect: non-scaling-stroke`.

## Accessibility rules

- Text contrast is at least 4.5:1. Use `--ed-signal-text`, never `--ed-signal`, for text.
- Every interactive element has a visible focus style, and inputs are labelled (`.ed-sr` for a visually hidden label).
- Check every page at 360px for horizontal overflow, with the header panels open as well as closed.
- Status is never carried by colour alone: there is always a word.
- Never put a `<script>` inside a JSX conditional, and never put `<` inside a JSX expression; compute it in the frontmatter.

## Building a page

1. Import `@/styles/editorial.css` and wrap the page in `<div class="ed ...">` inside `BaseLayout`, or use the division's shell.
2. Open with a kicker, a title, a dek and, for a front page, three panels.
3. Build sections with `.ed-section`, alternating grounds, and use the ledger, index and question-list components before writing new CSS.
4. Guard every database read. A failed read sets `x-era-degraded` so the CDN does not keep the page, and the page says the part could not be loaded.
5. Run `npx tsx scripts/route-register.mts` so the register shows the page as rebuilt.
