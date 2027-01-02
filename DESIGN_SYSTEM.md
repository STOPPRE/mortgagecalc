# Design system

The suite is styled with **VeraGood Atelier 0.5.0**. This file records what it takes
from Atelier, how it applies the chart and motion rules, and where it departs from them.

Every page uses it. The home page and every other calculator are written in plain CSS (`app/styles/suite.css`). The
mortgage calculator keeps Tailwind (`app/globals.css`) and a layout of its own, because the chat view is built from
the same parts. Both load `app/styles/frame.css`, so the masthead, the buttons and the accents are the same files.

## Adding a calculator

1. Put its math in `engine/`, with tests. The page and the agent tools call the same function.
2. Make its page in `app/(suite)/<name>/page.tsx` and its parts in `components/<name>/`.
3. Build it from `components/suite/`: `Masthead`, `Hero`, `Colophon`, `Fields`, `CopyLink`, `CountedMoney`, `SeriesKey`, `TimeChart` (one or two lines over the years), `SplitBars` (what a total is made of), `Schedule` (the table and its CSV), `useSavedForm` (links and the last visit), the motion hooks, and the checks, axis, format and CSV helpers.
4. Add a line to `components/suite/calculators.ts`, with its accent, a card to `components/home/cards.tsx` with a drawing of its own, and the page's address to `next.config.js`.
5. Give agents a tool for it in `mcp/tools/`, listed in `mcp/server.ts`, that says the same as the page. `tests/unit/mcp-suite.test.ts` compares the two.

## Drawings

The home page has no charts. Each card has a drawing of one thing that stands for its calculator: a house, two plants, a
chain, two hourglasses. They are in `components/home/drawings.tsx`, made of a 1.5px line, a tint, a solid and a hatch for
shade, all from the card's accent, with slate for what it is compared with. A drawing has to follow the slider and tell the
truth: a link is a year of the loan, the taller plant is the larger amount, and the sand is the time each saver has.

## Light and dark

There are two looks, and every page has the same two. Light is a white page (`#ffffff`) with cards in a cool light gray
(`#f1f4f6`). Dark is navy (`#0d1c27`) with cards one step lighter (`#132834`). No cream, no beige, and no dark section on a
light page: only the map of lights keeps its night, inside its own frame. This is where the suite departs from Atelier,
whose light page is cream. The light values are at the top of `app/styles/frame.css` and, for the mortgage page and the
chat view, in `app/globals.css`. Use the tokens and a new page gets both looks by itself. The light look says
`color-scheme: only light`, or Safari's Adaptive Dark Mode would darken it with colors of its own.

## Accents

Each calculator has one color for its headline figures, main chart, buttons and its line in the menu. Gold stays for
FinCast itself and the home page. `accent` in `components/suite/calculators.ts` picks it, and `data-accent` on the
page applies it, so giving a calculator another color is a change of one word. The mortgage page's accent is also
written out in `app/globals.css` for the chat view and the night section.

| Accent | For | Light, on page and card | Dark, on page and card | From |
| --- | --- | --- | --- | --- |
| gold | FinCast, home | `#80602a`, 5.8 and 5.2 | `#d8bc80`, 9.4 and 8.3 | Atelier gold |
| blue | Mortgage | `#305d78`, 7.1 and 6.4 | `#a4c9e1`, 9.9 and 8.7 | Atelier info |
| green | Growth | `#326347`, 7.0 and 6.3 | `#a2cfb0`, 10.0 and 8.8 | Atelier success |
| clay | Loan payoff | `#8f4f2d`, 6.3 and 5.7 | `#e3ab8b`, 8.6 and 7.6 | Ours, after the brand's terracotta |
| plum | Start early or late | `#7d4a5a`, 7.0 and 6.3 | `#dcb0bd`, 9.1 and 8.0 | Ours, after the brand's dusty rose |

The numbers are contrast ratios. Small text needs 4.5. Brick (Atelier error) is for errors, losses and limits, never an
accent. Amber (Atelier warning) is too close to gold to be one. Slate is for chart lines only: it is too faint for text.

## The mortgage page

The answer, what decides it and the roof chart come first. The details, the loan types, the map and past rates open on
request (`components/calculator/Fold.tsx`), stay open in that tab, and are always on paper. On the roof, gold means income decides,
blue cash, brick the loan limit and gray the down payment, here and everywhere else on the page.

## Where the tokens come from

| File | What it is |
| --- | --- |
| `app/styles/atelier-tokens.css` | A verbatim copy of Atelier's generated web tokens (`generated/web/tokens.css`, source revision `0a121c5`). Do not edit it. To update, copy the regenerated file over it. |
| `app/styles/frame.css` | What every page shares: type, accents, the masthead, buttons and icons. Its colors are tokens, apart from clay, plum and the white of the light look. |
| `app/styles/suite.css` | The rest, for the pages in `app/(suite)`. Every color, radius, duration and easing in it is a token. |
| `app/globals.css` | The mortgage page and the chat view. The same colors written out, because the chat view has no other file. |

The chart material stops (`--vg-chart-1-shadow`, `-light`, `-body`, `-edge`) are not in the
generated token file; Atelier ships them in its component stylesheet. They are declared at
the top of `frame.css` with the values from Atelier's `tokens.json`.

## What is used

- **Color.** Semantic roles only: `--vg-bg`, `--vg-surface`, `--vg-text`, `--vg-muted`, `--vg-line`, `--vg-gold`, `--vg-chart`, `--vg-control-border`, `--vg-focus-ring` and the status colors. Light and dark are separate mappings selected with `data-theme` on `<html>`. Gold is emphasis: headline figures, the measured series, the selected tab. On a calculator's page its accent does that.
- **Type.** Cormorant Garamond for editorial headings and headline figures, with the second line in italic, in the accent. Inter for interface and body text. The eyebrow is Inter 500, uppercase, 0.17em tracking, in the accent. The wordmark is Georgia, uppercase, 0.19em tracking. Next downloads both families when the site is built and serves them itself, so a visitor's browser contacts no font service.
- **Shape.** Fields 4px, buttons 5px, cards 6px, figure plates square. Content is separated by 1px `--vg-line` hairlines; shadows appear only on floating layers (tooltips).
- **Controls.** 44px minimum targets, visible labels, 2px focus ring, errors as text with `aria-invalid`, switches as `input[type=checkbox][role=switch]`.

## Charts

Atelier's chart rule: the measured series carries the Signature reflection in the page's accent, comparisons
are flat quiet slate, the baseline is an honest zero, exact values are available, and the
finding sits beside the plot.

- **Balance by year.** Scenario 2 is the accent line with the reflection rotated into a vertical fill beneath it (48% opacity). Scenario 1 is the slate comparison, dashed, with a surface-colored casing so it stays legible where it crosses the fill. The y-axis starts at zero.
- **Put in and growth.** The Signature horizontal comparison. Money put in is flat slate; growth is the accent's reflection along the bar's length (stops at 0, 55 and 100%). Both bars share one zero-based scale, with a 2px surface gap between segments. A loss is drawn as a hatched outline in the error color and labeled "Lost".
- **Still owed.** The same chart for a loan: as agreed is the slate line, paying extra the accent. Each line stops in the month its loan is gone. Three years or less is read month by month. With someone's `age` at the left edge, the years are ages.
- **Paid each year.** Columns on a zero base: the loan in flat slate, interest in flat accent on top.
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
| First view | `reveal` 900ms | The line charts draw from left to right, bars extend, hero text settles |
| Once | `light-study` 1500ms | The hero study draws; one pass of light crosses the accent's bars |

Nothing repeats. With reduced motion every state appears at once. When the page is
printed, reveals that were waiting to scroll into view complete immediately.

## Departures from the Atelier specimen

- **Type sizes are larger.** The specimen site sets eyebrows at 9px and small text at 10 to 11px. A working calculator needs more: eyebrows 11px, labels 12px, body 15px, inputs 16px on phones (which also stops iOS zooming on focus). Roles and ratios are unchanged.
- **Bars are 20px tall**, not the specimen's 14px, so segments are comfortable hover and focus targets.
- **The focus ring offset is 3px**, not 5px, so rings on stacked form fields do not touch.
- **Not adopted:** Atelier's Lottie icon set and motion-pattern player. The few icons here are inline SVG in the same line style.
