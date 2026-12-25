# Design

Sofaly should feel like a quiet, well-lit living room at night: dark, warm and calm, with the artwork doing the talking. The direction is called **Galerie + Veilleuse**: a gallery of large posters in horizontal rows, reached from a slim menu on the left, lit like a night light (depth, a soft gold glow on the one focused element, artwork that fades in behind the content). It must hold its own next to the major streaming apps and never look like a template.

## Principles

- **Remote first.** Exactly one element has focus, and it is obvious from the sofa. Directional keys move focus predictably; OK activates; Back closes exactly one layer.
- **Readable at 3 m.** Body text is at least 28 px on a 1920 x 1080 screen, captions at least 24 px. No thin weights below 32 px.
- **Warm and dark.** Warm black background, cream text, gold only for focus, terracotta only for accents and progress.
- **Artwork first.** Posters and backdrops carry the color. Chrome stays neutral: no garish gradients, no emoji, no decorative borders, no stacked shadows, no filler text. Every word on screen tells the viewer something.
- **French interface.** All visible text is French; code, comments and documentation stay in English. Interface text never uses an em dash: parts of a label are joined by a middle dot ("Épisode 2 · La lettre", "2020 · 1 h 30"), and running times read "2 h 30" from one hour.

## Tokens

The tokens live in `src/ui/tokens.css` as CSS custom properties. Screens use the tokens, never raw values. Sizes are px on the 1920 x 1080 layout webOS renders.

| Token                                    | Value                            | Use                                              |
| ---------------------------------------- | -------------------------------- | ------------------------------------------------ |
| `--color-bg`                             | `#0E0C0B`                        | Page background (warm black)                     |
| `--color-surface`                        | `#1A1614`                        | Panels, menus, resting controls                  |
| `--color-surface-raised`                 | `#241E1B`                        | Raised surfaces, keys, placeholders              |
| `--color-text`                           | `#F4EDE4`                        | Primary text; also the fill of a focused control |
| `--color-text-muted`                     | `#B8ADA2`                        | Secondary text, captions                         |
| `--color-focus`                          | `#D4A857`                        | Focus ring and halo (gold)                       |
| `--color-accent`                         | `#C2643F`                        | Accents, progress, active state (terracotta)     |
| `--color-accent-deep`                    | `#9E4A2B`                        | Progress fill on a focused cream surface (3:1)   |
| `--color-ok` / `--color-ko`              | `#8FAF7A` / `#C2643F`            | Probe results                                    |
| `--scrim`                                | `14 12 11`                       | Background channels for scrims over artwork      |
| `--font-caption` … `--font-display`      | 24, 28, 32, 40, 64, 104 px       | Caption, body, lead, heading, title, display     |
| `--radius-s` / `--radius` / `--radius-l` | 10 / 16 / 28 px, `--radius-pill` | Keys, posters and fields, panels, buttons        |
| `--space-1` … `--space-6`                | 8, 16, 24, 40, 64, 96 px         | Spacing on an 8 px rhythm                        |
| `--safe-x` / `--safe-y`                  | 96 / 64 px                       | Safe area: readable content stays inside it      |
| `--layout-*`, `--grid-columns`           | see `tokens.css`                 | Section poster grid (U1)                         |
| `--ease-out`                             | `cubic-bezier(0.16, 1, 0.3, 1)`  | Every transition and animation                   |
| `--duration-fast` … `--duration-screen`  | 160, 240, 480, 420 ms            | Ring fade, focus lift, panels, screen changes    |
| `--duration-row` / `--duration-slide`    | 460, 600 ms                      | Home row track, column slide                     |
| `--focus-scale`                          | `1.05`                           | Lift of a focused element (keys use 1.1)         |

## Focus

Every focusable control carries the `focusable` class. A focused element lifts with `transform: scale(var(--focus-scale))` and shows a 4 px gold ring 6 px away from its edge plus a soft gold halo. The ring and halo are a static `box-shadow` on an `::after` pseudo-element whose opacity fades in, so moving focus never repaints a blur. Buttons and keys also invert to cream with dark text, so focus is never shown by color alone. A control sets `--focus-radius` when its corners differ from `--radius`.

## Motion

- Only `transform` and `opacity` animate. No layout properties, no animated filters, no blur on large layers.
- A pushed screen fades in while settling from 101.5 % scale (`is-entering`); the screen revealed by Back settles back from 98.5 % (`is-returning`). Overlays (dialogs, keyboard, menus) only fade, and their panel rises 24 px. `src/ui/stack.ts` plays these classes and removes them on `animationend`.
- On Home, a row's track slides so the focused poster stays at the content edge (`--duration-row`), and the column slides so the focused row settles where the first row starts (`--duration-slide`) while the rows above it fade out. Nothing on Home moves on its own.
- Easing is exponential ease-out; nothing bounces.
- `prefers-reduced-motion: reduce` shortens every animation and transition to 1 ms: state changes stay, movement goes.

## Brand

The mark is a sofa: a terracotta backrest resting on a gold seat with rounded arms and two feet. `src/ui/brand/sofaly-mark.svg` is the in-app symbol (`brandMark()` and `brandTitle()` in `src/ui/logo.ts`); `src/ui/brand/sofaly-icon.svg` centres the same mark, about 80% of the width, on a flat, full-bleed warm square. The `iconColor` in generated app metadata matches the square's background. The square has no corners of its own and no transparency. The webOS icons `public/icon.png` (80 x 80) and `public/largeIcon.png` (130 x 130) are rendered from the icon SVG at exactly those sizes as opaque RGB PNGs, filled edge to edge, with at least 5 px of padding around the mark; render them again whenever the SVG changes. The wordmark is "Sofaly" set in Geist with tight tracking, never redrawn as an image. The actual launcher rendering remains to be checked on the TV.

## Typography

Sofaly bundles **Geist** (variable, Latin subset, SIL Open Font License), inlined in the stylesheet so the package keeps one script and one stylesheet. Its license ships with the app as `fonts/OFL.txt` (from `public/fonts/OFL.txt`). It falls back to LG's UI font, then the platform sans-serif. Titles use tight negative tracking (`--tracking-title`, `--tracking-tight` for display sizes); numbers use tabular figures so times do not jitter.

## Imagery

- Posters are 2:3 and load lazily (`loading="lazy"`, decoding async); a missing poster leaves a quiet `--color-surface-raised` tile with the title, never a broken image.
- Provider tags at the start of a name ("|FR|", "[4K]") are shown as a small muted badge before the title (`src/ui/names.ts`), never dropped, so two versions of a title stay distinguishable.
- Behind a section, the focused poster glows as an ambient light (`src/ui/ambient.ts`): drawn once at 96 x 54 px with a canvas blur, scaled up and cross-faded.
- Backdrops sit behind content under a scrim built from `--scrim`, strong enough for cream text to stay readable on any artwork.
- When a title has no backdrop, its poster stands in: blurred once at low resolution (canvas) and scaled up, never with a live CSS `filter: blur()`.
- Movie and series detail (`src/ui/detail.css`): a real backdrop fills the screen, sharp, under a static scrim that is darkest behind the text column and along the bottom edge. A backdrop identical to the poster, missing or failing to load is never stretched; the poster lights the room through the ambient canvas instead. The poster card stands at the bottom left; beside it, the kind, the title with its provider badge, the facts, a synopsis capped at a readable measure, then the actions: Lire with a play mark, or season pills (the applied season keeps a terracotta marker) above a quiet list of episode rows: no row background until focus, edges that fade inside the list's padding, and a tighter halo so its scrolling edge never cuts the focus.

## Navigation

- Each screen owns its focus; `src/ui/stack.ts` stacks screens and overlays. One Back press closes exactly one layer, and the revealed screen restores its own focus. Back on a root (Home or signed out) is left to the platform; on Home, Back in the open menu first closes it, and Back from a lower row first returns to the first one.
- Home (`src/ui/home.ts`) is the brand above horizontal rows (`src/ui/row.ts`). There is no hero carousel: Home stays light and opens on the first poster of the first row. Rows follow the provider's categories, movies and series alternating, each with up to 30 posters and a last "Tout voir" tile that opens the section on that category; when no listed category holds a title, one All row offers them all. Each row keeps its own position. The viewer's own rows (Continue, Favorites) go first and appear only when they hold titles.
- The left menu (`src/ui/rail.ts`) is part of Home, Movies and Series, not a layer. It shows icons at rest and opens into labels while one of its entries has focus (`:focus-within`), so its open state always matches focus. In a section it also lists the categories, All first, with the applied one marked by weight and a terracotta dot. A long list slides by transform one entry per step, keeping a neighbour in view past the focus; entries past its height fade out rather than being cut, so the focus ring and halo stay whole. Left from the first column (or Back from the grid) opens it on the applied category; Right leaves it; Back from it leaves the section. Movies and Series replace each other, so Back always returns Home.
- Settings choices never cycle with Left/Right. Languages (`src/ui/languages.ts`) shows the interface language first (Français or English, each named in itself), then each default as a row with its value and a chevron; OK opens a sheet of values on the right, like the player's panels, with a terracotta check on the current one. The sheets offer French and English, plus Off for subtitles; a language saved earlier from the wider list shows as-is on its row until changed. OK picks and returns to the row, Back closes the sheet unchanged, and Enregistrer commits. The screen states these are defaults only and what happens when a title lacks them.
- Diagnostic (`src/ui/diagnostic.ts`, the last entry of Home's menu) is read-only: name and value lines on one quiet `--color-surface` panel, values in cream with tabular figures. A reachable server or an active account adds a small `--color-ok` dot, a failure a `--color-ko` one; the words always carry the state. A newer release appears below the panel with its PC command on a raised chip. Check again is the only control and has focus; Back closes the screen.
- Search (`src/ui/search.ts`, from a section's menu or Home's) stacks its stops top to bottom: the query, Retry after a failed read, then the results as one poster row like a Home row. From Home it searches both catalogs: a Films row, then a Séries row, each only when it has results; the column slides the focused row into the results area and the other fades, as Home's rows do. Each result is named once, under its poster; the footer gives the focused result's position ("3 sur 11"), and the ambient light follows it.
- No browser scrollbars. A list that overflows its box scrolls itself as focus moves (`FocusList.scroller`): just enough to show the focused item and a neighbour past it, never a page at once, and smoothly unless motion is reduced.
- Poster grids use `moveInGrid` (`src/ui/grid.ts`): no wrap-around, and an edge returns no move, so the screen decides what lies beyond it.
- OK activates the focused control. Loading shows Cancel, a recoverable error Retry, an unrecoverable one Return (`src/ui/status.ts`).

## Player

- The video owns the screen. OK, Blue or a colour key brings up the chrome: the title over a top scrim, then a round Play/Pause pictogram on the left and Audio and Subtitles pills on the right edge, above a slim timeline (elapsed, track, remaining) over a bottom scrim. Panels open as a full-height sheet on the right: title and status fixed, options scrolling beneath one step at a time with a terracotta check on the current choice, and the subtitle diagnostic small at the foot. The settings of the text close the Subtitles panel, after the tracks, each with its value on the right: Décalage and Taille open their own sheet and Back returns to their entry; Fond noir is a switch that OK flips in place. A change shows at once on the text beside the panel. Captions are 40, 52 or 64 px (Moyenne by default), on a black box or, without it, with a dark outline. They sit 48 px above the bottom edge, and step up to 17% of the height while the chrome is shown. The chrome paints under captions and notices, and its bottom block stays below that raised line.
- Left/Right on the bare video or the timeline move a jump target by 10 s per press; a held key speeds up (30 s, then 60 s per repeat) and a turn the other way starts again at 10 s. A label above the playhead shows the target time and the distance while the buttons step aside, and a lighter preview segment spans from the position to the target in both directions. One seek follows 600 ms after the presses stop (after the key release where the TV reports it), or at once on OK. Back first drops a pending target, then hides the chrome.
- While the video plays, the chrome hides after 5 s without a press; paused, it stays. It fades in (opacity only).
- The progress fill is terracotta; the focused timeline thickens and rings its cream playhead in gold.

## TV performance

The LG C5 renders at 1920 x 1080 on a modest CPU. Keep 60 fps by animating only composited properties, keeping the number of live DOM nodes small (rows and grids render only what is near the viewport), loading images lazily and never running per-frame JavaScript for an animation CSS can do. On Home the column and its rows stay on their own compositor layers (`will-change`), so moving between rows re-composites them instead of re-rastering, and a press only builds the rows on screen: the rows one step away get their tiles once the slide is over. Measure a change of this kind with a Chromium performance trace at 1920 x 1080 and a 4x CPU slowdown, comparing a press between rows with a press along a row.
