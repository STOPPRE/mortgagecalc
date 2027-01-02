# FinCast

Calculators for money decisions that take years to play out, in one design and with one math library.

| Page | What it answers |
|---|---|
| `/` | A card for each calculator, with an example to try |
| `/mortgage` | How much house can you afford in the US, and what is holding the price down? |
| `/growth` | What do the same savings become under two sets of assumptions? |
| `/payoff` | When does a loan end, what does it cost, and what does paying extra save? |
| `/early-or-late` | Who ends with more: someone who invests early and stops, or someone who starts later and keeps going? |

[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) describes the design, and how to add a calculator.

## The mortgage calculator

![A map of every price a buyer could reach: income runs across, savings run up, and each color is the rule that decides there](app/%28mortgage%29/mortgage/opengraph-image.png)

- **The answer, with its reason.** The highest price, and the rule that sets it: income, cash or a loan limit. Then what would raise it most.
- **Six ways to pay.** Conventional, FHA, VA, USDA, jumbo and all cash, each with its own rates, insurance, fees and limits.
- **Your place.** Property tax, insurance, loan limits and closing costs for any US county, city or ZIP code.
- **A home you found.** Whether it fits, and if not, how much income, cash or debt it would take.
- **This week's mortgage rate**, or the one you were quoted.
- **For AI agents too.** The same math as an MCP server with nine tools for all four calculators, and a live mortgage chart in chat apps that can show one. See [mcp-server/README.md](mcp-server/README.md).

## Run it

You need Node 22.

```bash
npm install
npm run dev
```

Then open <http://localhost:3000>. No keys or accounts are needed.

## How the price is found

For a fixed loan-to-value, every lending rule turns into a ceiling on the price: one from the monthly payment, one from cash
(down payment, closing costs and reserves) and one from the loan limit. Mortgage insurance and rates only change at certain
loan-to-value steps, so between two steps the best price is at an edge or where two ceilings cross, and both have exact
formulas. Checking those few points gives the true highest price. There is no search loop and no upper limit.

Everything is in `engine/`, in plain TypeScript without dependencies. The website, the chat view and the MCP server
all use it, so they can't disagree. The first address, `/api/calculate`, is kept for old callers and is simpler: it leaves out
mortgage insurance, closing costs and loan limits, so its prices are higher.

## Where the numbers come from

| | Source |
|---|---|
| Mortgage rates | CFPB Average Prime Offer Rate, weekly. The server looks it up and keeps a saved copy as a fallback |
| Past rates | FHFA's monthly survey through 2016, the CFPB rate since |
| Property tax | Our own calculation from the Census Bureau's American Community Survey. State tax records in seven states where taxes reset at a sale, with each town's own rate in Maryland and Michigan. In other counties where the typical bill is over the $10,000 a year the survey counts to, the county's rate is our own calculation from the state's rates by town in New Jersey and New York, the city's own in Falls Church, Virginia, our own rough estimate from the survey in Suffolk County, New York, and in Manhattan the lowest rate that fits such a bill |
| Home insurance | County premiums from the same survey, moved to the latest month with a Bureau of Labor Statistics price index |
| Home values | The same survey, brought to 2025 with its newest one-year edition |
| Loan limits and rules | FHFA, HUD, Fannie Mae, VA and USDA |
| Mortgage insurance on conventional loans | Our own estimate. The average by down payment and debts comes from federal records of 2025 home loans (HMDA). What a lower score adds follows the federal capital rule for Fannie Mae and Freddie Mac (12 CFR 1240.33) |
| What score and down payment do to a conventional loan's rate | Our own estimate. It follows the same rule, set to two fees named in a report to Congress (IN12151). What large loans and condos add was measured in the loan records |
| Closing costs | The same loan records, for lender fees by kind of loan and for title fees by state. Counties in five states whose title fees are far from their state's have their own, and so has the rest of those states. Then the taxes and recording fees that states, counties and towns publish |

HUD names a highest debt ratio only for loans its software doesn't approve (43% to 50%), and the VA names none. The 50% used here is
an assumption, and the tools say so wherever it counts.

Every lending number is in `data/lending-rules.json` with its source, and every tax that buyers pay at closing in
`data/closing-taxes.json` and `data/closing-taxes-towns.json`. Property tax and home insurance are estimates for a typical
home in the area, and each can be replaced with a real quote.

What a mortgage insurer charges, or Fannie Mae and Freddie Mac for a lower score, isn't copied from their price lists, which aren't
ours to share. `scripts/data/build-costs.mjs` works out an estimate, and says how. Don't take it for a price: a real quote can
be a good deal higher or lower.

BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov. The
date they were retrieved is in `data/insurance-index.json`.

This product uses FHFA data but is neither endorsed nor certified by FHFA.

**Please don't add data from FRED or Freddie Mac's rate survey.** Their terms don't allow storing or sharing it.

### Keeping it current

| When | What |
|---|---|
| Any time | `npm run data:rates` refreshes the saved rates, the rate history and the insurance index. Then run `npm run mcp:view` |
| After a new Census survey | It comes out about once a year. Change `FIVE_YEAR` or `ONE_YEAR` in `scripts/data/census.mjs`, then run `npm run data:places`. A new `ONE_YEAR` also needs that year's average in `base` in `data/insurance-index.json`: the build stops until it is there. Put the same `base` into `tests/unit/fixtures/insurance-index.json`, and run `npm run mcp:view` |
| Each January | New loan limits. Update `data/lending-rules.json` and `scripts/data/loan-limits.json`, then run `npm run data:places` and `npm run mcp:view` |
| Each October | FHFA's yearly housing report comes out, with the credit scores of the loans made the year before. The federal records of those loans are out by then. Change `YEAR`, `BASELINE` and `SCORES` at the top of `scripts/data/build-costs.mjs` and run `npm run data:costs` (it downloads 1.4 GB, and stops if the numbers look wrong). Then change the year in the table above and in `components/calculator/About.tsx`, and run `npm run mcp:view` |
| When a tax at closing changes | `recheck` in `data/closing-taxes.json` lists what to look at again, by month. After adding a town, run `python3 scripts/data/zip-homes.py` (it reads 450 MB from the Census Bureau), then `npm run data:places`. After any change, run `npm run mcp:view` |
| When a state publishes new tax tables | Update `scripts/data/official-tax.json`. For towns in Maryland and Michigan, change the year and address in `scripts/data/read-local-tax.mjs` and run it on a Mac. Then run `npm run data:places` |

## Tests

```bash
npm test                 # the engine, data, charts and MCP server, with thousands of random buyers
npm run test:e2e         # the website in Chromium, on a computer and a phone
npm run test:safari      # the same in Safari's engine
npm run test:reference   # the solver against a separate brute-force one in Python
```

The first time, `npx playwright install chromium webkit` gets the browsers. On GitHub, every pull request also runs the
browser tests in Safari's engine, on a Mac (`.github/workflows/safari.yml`).

The engine is checked in two independent ways: a stand-in loan officer (`tests/unit/helpers/lender.ts`) that decides one
application at a time from the published rules, and a brute-force solver in Python (`tests/reference/reference.py`). Neither
shares any code with the engine. `FC_SEED=7 npm test` tries other random buyers, and `FC_SCALE=20 npm test` tries 20 times
as many.

After a change to `components/calculator/`, `components/charts/`, `engine/`, `data/`, `app/globals.css` or `mcp/view/`, run `npm run mcp:view` to rebuild the
chat view. A test fails if you forget.

`verification/` holds a few click-through flows for a page checker that isn't in this repository. The tests above don't need it.

## What it leaves out

Upkeep, flood insurance, owner's title insurance (which is optional), special assessments, income tax effects, income limits
that depend on the county or on how many people live in the home, and each lender's own extra rules. It covers one-unit homes
the buyer will live in. It is for planning, not a loan offer or financial advice.

## Deploy

It needs a server for `/api/rates`, `/api/places` and `/api/mcp`, so a static export won't do. The page itself is made once per deploy,
so that it opens fast even when the server was asleep. The rates in it are from that day: the browser asks for this week's right away,
and the page moves to them a moment later. It is set up for [Firebase App Hosting](https://firebase.google.com/docs/app-hosting):
`.firebaserc` names the project, `firebase.json` the backend, `apphosting.yaml` says how big the server is, and `SITE` in
`mcp/view/contract.ts` is the public address. Start with `nvm use`: Firebase's tool, version 16, refuses to run on anything older than
Node 22.

**Only this calculator is in the project for now**, with the list for its MCP server, so its server runs with App Hosting's default account. That account can read, change
and delete the databases, users and files of the whole project. Before an app with a database or user accounts moves in, every server there
needs an account of its own. An app that stores files belongs in another project, because Google's role for these servers covers every
storage bucket. A spend cap pauses every server in the project.

**The first time**, an owner of the project makes the backend. The project has to be on the Blaze plan. This puts nothing online:

```bash
npx firebase-tools@16.0.1 apphosting:backends:create --project financial-calculators-2026 --backend afford-calc --primary-region us-central1 --root-dir / --runtime nodejs22 --non-interactive
```

### The list for the MCP server

The pages are open to everyone. `/api/mcp` is only for Google accounts on a list. An app such as Claude sends its owner to `/connect`, they
sign in with Google and press Allow, and the server looks at the list again at every request. The code is in `server/access/`. The list is in
the project's database and not in this repository, which is public:

```bash
gcloud auth application-default login                  # once
node scripts/access.mjs list                           # who is on it, and what they connected
node scripts/access.mjs allow someone@gmail.com
node scripts/access.mjs remove someone@gmail.com       # every app they connected stops at once
node scripts/access.mjs disconnect <connection>        # only one app
```

**Set it up once**, before the first deploy with it. Until all of it is there, a server online lets nobody use `/api/mcp`:

1. Make the database, which no browser may read:

   ```bash
   npx firebase-tools@16.0.1 firestore:databases:create "(default)" --location us-central1 --project financial-calculators-2026
   npx firebase-tools@16.0.1 deploy --only firestore:rules --project financial-calculators-2026
   ```

2. In the Firebase console under Authentication, turn on Google as a way to sign in, and add the site's address to the authorized domains.
3. Under Project settings, add a web app. Put its config in `apphosting.yaml` as `FIREBASE_WEB_CONFIG`, in one line of JSON with `apiKey`,
   `authDomain`, `projectId` and `appId`.
4. Make the key that signs the tokens, with 32 characters or more, such as from `openssl rand -base64 48`, and let it give the backend
   access. A new key signs everyone out of their apps.

   ```bash
   npx firebase-tools@16.0.1 apphosting:secrets:set mcp-signing-secret --project financial-calculators-2026
   ```

5. Put the first person on the list.

Old sign-ins can be deleted by Firestore itself: add a time-to-live policy on `deleteAt` for `mcp_apps`, `mcp_pending`, `mcp_codes` and
`mcp_grants`. Nothing depends on it.

On your own computer `/api/mcp` is open with `npm run dev`. A built server needs `MCP_OPEN=1` for that. Never set it online.

**To deploy** what is in this folder:

```bash
npx firebase-tools@16.0.1 deploy --only apphosting:afford-calc --project financial-calculators-2026
```

After the first time, compare the address it prints with `SITE`. No test notices a wrong one.

**To check** what is online, run the browser tests against it:

```bash
BASE_URL=https://afford-calc--financial-calculators-2026.us-central1.hosted.app npx playwright test tests/e2e/api.spec.ts tests/e2e/page.spec.ts tests/e2e/rates.spec.ts
```

**To go back**, open the Firebase console: Hosting & Serverless > App Hosting > afford-calc > Rollouts. The menu of an older
version has "Roll back to this build". That works for builds of the last 14 days and for the five newest that succeeded.

**What it can cost:** at most two servers run at once, which limits the bill for computing. A spend cap in the Firebase console limits it
further: once it is reached, the site is paused until the next month. Outgoing traffic is billed separately, and no spend cap covers it.

**From GitHub**, every push to `main` is deployed once the types, the tests and a build have passed. That needs the repository secret
`FIREBASE_SERVICE_ACCOUNT`, the JSON key of an account made only for deploying. It needs few rights: Firebase App Hosting Developer, Service
Usage Consumer and Storage Bucket Viewer on the project, Service Account User on `firebase-app-hosting-compute`, and Storage Object Creator
on the bucket whose name starts with `firebaseapphosting-sources`, which the first deploy by hand makes.

## License

[MIT](LICENSE), for the code and for our own work on the data. The numbers in `data/` come from public records, were worked out
from them, or are our own assumptions, as described above. If you pass on the insurance index, keep the BLS notice above and
its date.
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) lists the open-source code inside the built files.
