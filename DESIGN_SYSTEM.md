# Design system

The suite is styled with **VeraGood Atelier 0.5.0**. This file records what it takes
from Atelier, how it applies the chart and motion rules, and where it departs from them.

The home page and the growth calculator use it. The mortgage calculator still has its own look
(`app/globals.css` and Tailwind) until its redesign, and a layout of its own, so the two never mix.

## Adding a calculator

1. Put its math in `engine/`, with tests. The page and the agent tools call the same function.
2. Make its page in `app/(suite)/<name>/page.tsx` and its parts in `components/<name>/`.
3. Build it from `components/suite/`: `Masthead`, `Colophon`, `Fields`, `CopyLink`, `CountedMoney`, `SeriesKey`, the motion hooks, and the axis, format and CSV helpers.
4. Add a line to `components/suite/calculators.ts`, a card to `components/home/cards.tsx`, and the page's address to `next.config.js`.

## Where the tokens come from

| File | What it is |
| --- | --- |
| `app/styles/atelier-tokens.css` | A verbatim copy of Atelier's generated web tokens (`generated/web/tokens.css`, source revision `0a121c5`). Do not edit it. To update, copy the regenerated file over it. |
| `app/styles/suite.css` | The suite's own styles. Every color, radius, duration and easing in it is a token. |

The chart material stops (`--vg-chart-1-shadow`, `-light`, `-body`, `-edge`) are not in the
generated token file; Atelier ships them in its component stylesheet. They are declared at
the top of `suite.css` with the values from Atelier's `tokens.json`.

## What is used

- **Color.** Semantic roles only: `--vg-bg`, `--vg-surface`, `--vg-text`, `--vg-muted`, `--vg-line`, `--vg-gold`, `--vg-chart`, `--vg-control-border`, `--vg-focus-ring` and the status colors. Light and dark are separate mappings selected with `data-theme` on `<html>`. Gold is emphasis: headline figures, the measured series, the selected tab.
- **Type.** Cormorant Garamond for editorial headings and headline figures, with the second line in gold italic. Inter for interface and body text. The eyebrow is Inter 500, uppercase, 0.17em tracking, gold. The wordmark is Georgia, uppercase, 0.19em tracking. Next downloads both families when the site is built and serves them itself, so a visitor's browser contacts no font service.
- **Shape.** Fields 4px, buttons 5px, cards 6px, figure plates square. Content is separated by 1px `--vg-line` hairlines; shadows appear only on floating layers (tooltips).
- **Controls.** 44px minimum targets, visible labels, 2px gold focus ring, errors as text with `aria-invalid`, switches as `input[type=checkbox][role=switch]`.

## Charts

Atelier's chart rule: the measured series carries the Signature gold reflection, comparisons
are flat quiet slate, the baseline is an honest zero, exact values are available, and the
finding sits beside the plot.

- **Balance by year.** Scenario 2 is the gold line with the reflection rotated into a vertical fill beneath it (48% opacity). Scenario 1 is the slate comparison, dashed, with a surface-colored casing so it stays legible where it crosses the gold. The y-axis starts at zero.
- **Put in and growth.** The Signature horizontal comparison. Money put in is flat slate; growth is the gold reflection along the bar's length (stops at 0, 55 and 100%). Both bars share one zero-based scale, with a 2px surface gap between segments. A loss is drawn as a hatched outline in the error color and labeled "Lost".
- **Identity is never color alone.** Each scenario has a line style (dashed or solid) as well as a color, a legend with values, and the schedule table as the data table.
- **Inspection.** Pointer: a crosshair with a tooltip listing both values and the difference. Keyboard: the chart is one tab stop; arrow keys move a year, Page Up and Page Down move five, Home and End jump to the ends, and each position is announced. On narrow screens the caption and legend become the readout instead of a floating tooltip, so nothing covers the lines.

The palette was checked with a color-vision validator. Gold and slate separate well
(deltaE 22 on the light surface, and the pair passes on the dark one). Slate on the light surface has 2.3:1 contrast, below
the 3:1 target for marks. That is Atelier's intended quiet comparison color, so the relief
is built in: the dashed style, the legend values, exact values on inspection and the table.

## Motion

Atelier's motion contract: one easing (`cubic-bezier(0.22, 1, 0.36, 1)`), five durations,
finite, no loops, useful when still, and the device's reduced-motion setting always wins.

| Moment | Duration token | What happens |
| --- | --- | --- |
| Press | `press` 120ms | Buttons move 1px |
| Hover, focus, switch, tab | `transition` 240ms | Color and position ease |
| Inputs change | `icon` 600ms | Lines, both axes, bars and headline figures move to their new values. Interruptible: a new change starts from what is on screen |
| First view | `reveal` 900ms | The growth chart draws from left to right, bars extend, hero text settles |
| Once | `light-study` 1500ms | The hero study draws; one pass of light crosses the gold bars |

Nothing repeats. With reduced motion every state appears at once. When the page is
printed, reveals that were waiting to scroll into view complete immediately.

## Departures from the Atelier specimen

- **Type sizes are larger.** The specimen site sets eyebrows at 9px and small text at 10 to 11px. A working calculator needs more: eyebrows 11px, labels 12px, body 15px, inputs 16px on phones (which also stops iOS zooming on focus). Roles and ratios are unchanged.
- **Bars are 20px tall**, not the specimen's 14px, so segments are comfortable hover and focus targets.
- **The focus ring offset is 3px**, not 5px, so rings on stacked form fields do not touch.
- **Not adopted:** Atelier's Lottie icon set and motion-pattern player. The few icons here are inline SVG in the same line style.
