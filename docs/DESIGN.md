# Design

Sofaly should feel like a quiet, well-lit living room at night: dark, warm and calm. The reference is the Apple TV interface: content first, very little chrome, generous spacing and one clear focus at a time. It must look like a finished product, not a template.

## Principles

- **Remote first.** Exactly one element has focus, and it is obvious from the sofa. Directional keys move focus in a predictable grid; OK activates; Back returns to the previous screen.
- **Readable at 3 m.** Body text is at least 28 px on a 1920 x 1080 screen, labels at least 24 px. No thin weights below 32 px.
- **Warm and dark.** Warm black backgrounds, off-white text, gold only for focus, terracotta only for accents and progress.
- **Restraint.** No gradients beyond a barely visible vignette, no emoji, no decorative borders, no stacked shadows, no filler text. Every word on screen tells the viewer something.
- **French interface.** All visible text is French; code, comments and documentation stay in English.

## Tokens

The tokens live in `src/ui/tokens.css` as CSS custom properties. Screens use the tokens, never raw values.

| Token                     | Value                            | Use                                          |
| ------------------------- | -------------------------------- | -------------------------------------------- |
| `--color-bg`              | `#0E0C0B`                        | Page background (warm black)                 |
| `--color-surface`         | `#1A1614`                        | Panels, rows, cards                          |
| `--color-surface-raised`  | `#241E1B`                        | Focused or raised surfaces                   |
| `--color-text`            | `#F4EDE4`                        | Primary text                                 |
| `--color-text-muted`      | `#B8ADA2`                        | Secondary text, captions                     |
| `--color-focus`           | `#D4A857`                        | Focus ring and glow (gold)                   |
| `--color-accent`          | `#C2643F`                        | Accents, progress, active state (terracotta) |
| `--color-ok`              | `#8FAF7A`                        | Result: supported                            |
| `--color-ko`              | `#C2643F`                        | Result: not supported (shares terracotta)    |
| `--radius`                | `16px`                           | Rounded corners of surfaces                  |
| `--space-1` … `--space-6` | 8 to 96 px                       | Spacing scale                                |
| `--font-body`             | 28 px                            | Body text                                    |
| `--font-title`            | 64 px                            | Screen titles                                |
| `--font-display`          | 112 px                           | Wordmark on the home screen                  |
| `--ease`                  | `cubic-bezier(0.2, 0.8, 0.2, 1)` | All transitions                              |
| `--duration`              | `200ms`                          | Default transition (150 to 250 ms range)     |

Sizes are in px for a 1920 x 1080 layout; webOS renders web apps at that resolution.

## Focus

A focused element scales to 1.04, lifts onto `--color-surface-raised` and gets a soft gold glow (`0 0 0 3px` gold ring plus a 24 px gold halo at low opacity). The transition uses `--duration` and `--ease`. Focus is never shown by color alone: the scale and ring change too.

## Typography

The system font stack starts with LG's UI font and falls back to platform sans-serif fonts. No web font is bundled, to keep the package small. Titles use a light negative letter spacing; captions use small caps spacing (`0.08em`) in `--color-text-muted`.
