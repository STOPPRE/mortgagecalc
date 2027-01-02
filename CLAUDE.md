# CLAUDE.md

## Project

- **Name:** FinCast, a suite of financial calculators: a home page, mortgage affordability, investment growth, loan payoff and starting early or late so far
- **Platform:** web (Next.js 16, React 19, Tailwind 3, TypeScript), plus an MCP server and a chat view built from the same code
- **Backend:** the server reads files in `data/` and two public feeds (CFPB rates, BLS insurance index). Firestore and Firebase sign-in are only for who may use
  the MCP server
- **Hosting:** Firebase App Hosting, backend `afford-calc` in the project `financial-calculators-2026`. Only this calculator is in there for
  now. "Deploy" in `README.md` says what to do before another app joins. Settings in `.firebaserc`, `firebase.json` and `apphosting.yaml`
- **This repo is public.** No personal details, no keys, no local paths, no data we aren't allowed to share

## Definition of done

Loop until every line is true. Come back only when it is, or when something only a person can decide is in the way.

1. `npm run typecheck` and `npm run build` finish without errors.
2. `npm test` passes. New logic has tests, and they need no network: market data is replaced by a fixed week, in `tests/unit/fixtures/`.
3. `npm run test:e2e` and `npm run test:safari` pass. A new path through the page has a test that drives the real page.
4. Every changed part has been looked at in a picture: 320, 390, 768 and 1440 px, light and dark.
5. Tell the owner what to look at, and what was not checked.

Never call something done without a real check that passed. Never loosen a test to make it pass.

## How it fits together

- `engine/`: all the math, in plain TypeScript with no dependencies and no I/O. The page, the chat view, the API and the MCP
  tools all call it. Never work out a price, a payment or a limit anywhere else.
- `server/`: places (from files) and market data. `createMarket({ now, fetch })` is the seam: tests pass their own clock and fetch.
- `server/access/`: the sign-in for `/api/mcp`, for Google accounts on a list. `access.ts` has the rules and knows nothing of Firebase, `createAccess` is the seam for
  tests. The list is in Firestore (`scripts/access.mjs`), never in this public repo. A server online without its settings is closed, not open.
- `app/(suite)/`: the home page and every calculator in the shared design. `components/suite/` has the shared parts, `components/growth/`, `components/payoff/`, `components/start/` and
  `components/home/` the pages. `DESIGN_SYSTEM.md` says how it looks and how to add a calculator. No Tailwind here.
- `app/(mortgage)/`: the mortgage page at `/mortgage`, in the same design but with its own layout and Tailwind. `app/styles/frame.css` is what it shares with the rest. Links from when it lived at `/` are
  sent on by the script in `app/(suite)/layout.tsx`.
- `app/(mortgage)/mortgage/page.tsx`: made once, when the site is built. A server that was asleep took 6 to 8 seconds to make it for a visitor. The rates in
  it are from that day, so nothing but `useMarket` may use them: it brings this week's from `/api/rates`.
- `mcp/`: tools, texts and the chat view. `mcp/view/page.json` is built, never edited.
- `components/`: `calculator/` is the mortgage page, `charts/` the drawings. Anything a person can touch or a test looks for has a `data-testid`.
- `data/`: built by `scripts/data/`. `data/lending-rules.json` is the one place for lending numbers, each with its source.
  `data/closing-taxes.json` and `closing-taxes-towns.json` have the taxes and recording fees buyers pay at closing, and what to check again when.

## Things that have bitten us

- **Node 22**, no other version (`.nvmrc`). Older ones fail in confusing ways, and a deploy refuses a range such as `>=22`.
- Everything in the folder that `.gitignore` doesn't name is uploaded when someone deploys by hand. `ignore` in `firebase.json` leaves
  out more, such as `public/index.html`, which is Firebase's own welcome page.
- `next build` replaces the files that `next start` is serving. Stop that first. `next dev` has its own folder.
- Tailwind takes `if (!link)` for a class named `!link`. If `link` is also a class in `globals.css`, the rule it writes has no selector,
  and the build stops with "Invalid empty selector". Add the name to `blocklist` in `tailwind.config.js`.
- Next's names for its files change with every build and every version. A test that needs one looks for what is in it.
- After a change to `components/calculator/`, `components/charts/`, `engine/`, `data/`, `app/globals.css` or `mcp/view/`, run `npm run mcp:view`, or a test fails.
- The chat view's page is stored compressed because Next's minifier corrupts it as plain text.
- Code from a new package inside the chat view or the local server needs a line in `THIRD-PARTY-NOTICES.txt`. A test says which.
- **Money is judged to half a cent**, in the engine and in tests. Never compare two amounts for exact equality.
- **Measure speed for Manhattan too**, not only for a typical place. Closing taxes jump at nine prices there, so everything takes
  longer, and the page once froze for a second at every digit typed. `tests/unit/roof.test.ts` guards this.
- **A price line has two sides.** Lenders cut the loan's share of the price off after two decimals (`LTV_GRACE`), so a down payment
  a few dollars short of 20% counts as 20% once someone types it. A purchase we pick has to cost the same when it is typed back.
- **Random tests:** draw amounts with `between` and `upTo` from `tests/unit/helpers/numbers.ts`. `fc.double` draws almost only
  numbers near zero, and `fc.option(..., { freq: 1 })` never draws a value at all. Count how often a property really checks
  something, and assert that count. A property must not return its `expect(...)`. Pin a rare case that once failed with `examples`.
  Try other seeds after touching the engine: `FC_SEED=7 npm test`.
- Tailwind breakpoints are in pixels here (`min-[380px]:`). Rem ones break the build. The `.tone-*` chart colors live outside
  Tailwind's layers, because it would drop them.
- **Safari:** a finger's `click` says it came from a mouse, so remember the type from `pointerdown`. But never call
  `preventDefault()` there: Safari then sends no click at all, and the tap does nothing. Anything laid out past the right edge,
  even for one frame, leaves the page scrolling sideways.
- **Safari's Adaptive Dark Mode** (27.3, a setting people turn on) darkens every light page that doesn't say `color-scheme: only light`, also one
  with a dark look of its own: white turned to navy, and the cream we had to brown. No script can see that it does, and neither can a test.
- **Safari ends a smooth scroll** wherever it is when the page gets longer on the way, as it does when a chart further down is drawn. So a jump down the
  page looks whether it arrived (`jumpTo` in `Header.tsx`).
- **Safari paints nothing** while scripts are still on their way until enough text is in sight, and text that was hidden when it was
  laid out never counts. Asking for the scroll position lays the page out, so `app/(mortgage)/layout.tsx` does that last. A test that hangs only in
  Safari's engine can mean a blank page: look at `performance.getEntriesByType('paint')` before you change the test.
- **Most of the page follows the typing a moment later** (`useDeferredValue`), and a drawing can be worked out and then thrown away.
  What the next press relies on, such as the chart's scale, belongs in a layout effect, never in a ref written while rendering.
- **Typing before the page is awake:** the small script in `app/(mortgage)/layout.tsx` notes it down and `useEarly` takes it over. React repeats
  the focus from that moment as an event that isn't `isTrusted`. Selecting the box's text on that one would lose the first digit.
- **A box whose text changes while someone is in it** (a place arrives, Back, an arrow key): the browser puts the cursor behind the
  new text, and what they type is glued to it. Every box needs `useSwapped` from `fields.tsx`.
- **The address:** what a script puts there with `history.replaceState` or `pushState`, Next writes again a few milliseconds later, unless it
  carries Next's own mark, and by then someone may have opened a link. So on the mortgage calculator's page only `write` in `use-numbers.ts`
  does that. It leaves out the rest of what Next keeps in an entry. Next needs that after a `next/link`, so link to this page and away from
  it with a plain `<a>`.
- **A test's click is instant and perfectly still, a person's is neither.** While the button is down, the smallest move undoes a
  selection made by a script, and new digits then land in the middle of the old number. And if the page moves in that time, the
  click never arrives (`letGo`). `press` in `tests/e2e/inputs.spec.ts` clicks the way a hand does.
- **Tests in Safari's engine:** no screenshots in traces, and no video. macOS keeps every frame until it restarts, and a full
  run once filled a Mac's memory and disk. `boundingBox()` gives the old place of a chart label that moved, so measure inside
  the page with `getBoundingClientRect()`.
- Node and browsers can write the same number differently (`$400.0K` and `$400K`), and React then draws the whole page again. Give
  `Intl.NumberFormat` both its smallest and its largest number of decimals.
- "Today" is the date on the US East Coast (`usDay`). The rate table already holds next week's row, which starts on its Monday.
- The BLS feed allows 25 calls a day. "The insurance index is not usable" in the log only means today's are used up.

- **Firebase's sign-in window** needs `apis.google.com`, and Firebase's emulators need Java. So no test here signs in with Google: after a change to
  `components/connect/`, connect once for real.

## Rules for data

- Never add anything from FRED or Freddie Mac's rate survey: their terms forbid storing or sharing it.
- The Bureau of Labor Statistics asks for its notice and a retrieval date wherever its index is used, and FHFA for its sentence (`loanLimits.notice` in
  `data/lending-rules.json`). Keep them on the page, in the chat view, in the server's instructions, the methodology and `get_housing_market_data`,
  and in both READMEs.
- Never copy a price list from a mortgage insurer, Fannie Mae, Freddie Mac or a title-fee service such as LodeStar: they aren't ours to share.
  Insurance, rate adjustments and title fees are our own estimates from federal records, made by `scripts/data/build-costs.mjs`. Call them estimates.
- Rates are weekly averages. Don't call them live or real-time.
- Tax and insurance are estimates. Say so, and always let people type their own.
- HUD publishes a highest debt ratio only for loans its software doesn't approve (43% to 50%, Handbook 4000.1, II.A.5.d.viii), and the VA none. Our 50%
  is an assumption and must stay labelled as one.

## For a person to check

- A real iPhone, and the chart inside a real Claude or ChatGPT chat.
- How it looks and feels.
- Committing, deploying, and anything that costs money or changes an account.
