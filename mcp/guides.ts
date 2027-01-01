import closingTaxes from '@/data/closing-taxes.json'
import townTaxes from '@/data/closing-taxes-towns.json'
import { INSURANCE_INDEX, listed, PROGRAM_NAMES, RULES, usd, type ProgramId } from '@/engine'

/** Reference pages for agents, written from the rules file so they always match what the calculators do. */

const pct = (fraction: number) => `${Number((fraction * 100).toFixed(3))}%`
const cite = (r: { source: string; sourceUrl: string }) => `Source: ${r.source} (${r.sourceUrl})`

const { closing, conventional, fha, jumbo, loanLimits, pmi, pricingFees, rateSpread, usda, va } = RULES
const { DC, NY } = closingTaxes.states
const manhattan = closingTaxes.counties['36061']
/** The states where buyers pay a tax on the sale or on the mortgage. */
const taxing = Object.values(closingTaxes.states).filter((s) => 'deed' in s || 'whole' in s || 'loan' in s)
/** A rate written in percent: 1.925 -> "1.925%". */
const tax = (percent: number) => `${percent}%`

const GUIDES: Record<ProgramId, () => string[]> = {
  conventional: () => [
    `- Credit score: at least ${conventional.minScore}, the lowest that one large mortgage insurer says it takes. Many lenders still want ${conventional.usualMinScore}.`,
    `- Down payment: at least ${pct(1 - conventional.maxLtv)}, or ${pct(1 - conventional.maxLtvFirstTimeBuyer)} for first-time buyers (standard loan sizes only).`,
    `- Debt ratio (housing plus debts, over gross income): up to ${pct(conventional.debtRatioCap)}. Mortgage insurance costs more above ${pct(conventional.debtRatioCompensated)}.`,
    `- Loan size: up to ${usd(loanLimits.baseline)} in most counties in ${loanLimits.year}, and more in costly ones.`,
    `- Mortgage insurance: charged with less than 20% down, priced by score, down payment and term. It ends when the scheduled balance reaches 78% of the original value, and can be dropped on request at 80%.`,
    `- Rate: the market average, moved by our estimate of what Fannie Mae and Freddie Mac charge for this score and down payment. A one-time fee of 1% of the loan counts as ${1 / pricingFees.pointsPerRatePercent} points of rate.`,
    cite(conventional), `Mortgage insurance: ${pmi.source} (${pmi.sourceUrl})`, `Pricing fees: ${pricingFees.source} (${pricingFees.sourceUrl})`,
  ],
  fha: () => [
    `- Credit score: ${fha.scoreForLowDown} or more for ${pct(1 - fha.maxLtv)} down; ${fha.minScore} to ${fha.scoreForLowDown - 1} needs ${pct(1 - fha.maxLtvLowScore)} down.`,
    `- Up-front premium: ${pct(fha.upfront)} of the loan, added to the balance.`,
    `- Yearly premium on loans over 15 years: ${pct(fha.annual.over15Years.atOrBelow[0].rate)} to ${pct(fha.annual.over15Years.atOrBelow[2].rate)}, or ${pct(fha.annual.over15Years.above[0].rate)} to ${pct(fha.annual.over15Years.above[2].rate)} on loans above ${usd(fha.largeLoan)}. It lasts 11 years with 10% or more down, otherwise as long as the loan.`,
    `- Debt ratio: HUD's guide is ${pct(fha.guideHousingRatio)} for housing and ${pct(fha.guideDebtRatio)} in all. Software often approves more. A loan it doesn't approve can't go above ${pct(fha.guideDebtRatio)}, or 50% with compensating factors. The ${pct(fha.debtRatioCap)} cap used here is this tool's assumption, not a HUD rule.`,
    `- Loan size: from ${usd(loanLimits.fhaFloor)} in low-cost counties, more in costly ones (${loanLimits.year}).`,
    '- Condos: only in a building HUD has approved, or with approval for the single unit (24 CFR 203.43b). This tool can\'t check that.',
    `- Rate: ${Math.abs(rateSpread.fha)} points below the conventional average (${rateSpread.source}).`,
    cite(fha),
  ],
  va: () => [
    '- For veterans, service members and some surviving spouses. No down payment and no monthly mortgage insurance.',
    `- Funding fee, added to the balance: ${va.fundingFee.first.map((f) => pct(f.rate)).reverse().join(', ')} on first use with 0%, 5% and 10% down; ${pct(va.fundingFee.later[2].rate)} on later use with nothing down. None for veterans with disability pay.`,
    `- Debt ratio: ${pct(va.guideDebtRatio)} is the VA's guide, and it names no highest one. The ${pct(va.debtRatioCap)} cap used here is this tool's assumption, not a VA rule. Lenders also check leftover income, which this tool can't.`,
    '- Loan size: no limit with full entitlement, which this tool assumes.',
    '- Condos: only in a building the VA has approved (38 CFR 36.4360). This tool can\'t check that.',
    `- Rate: ${Math.abs(rateSpread.va)} points below the conventional average (${rateSpread.source}).`,
    cite(va),
  ],
  usda: () => [
    '- For homes in areas USDA counts as rural. No down payment.',
    `- Income limit: ${usd(usda.incomeLimit1to4)} for one to four people and ${usd(usda.incomeLimit5to8)} for five to eight in most counties, higher in costly ones. This tool only checks the second figure.`,
    `- Fees: ${pct(usda.upfrontOfTotal)} up front, added to the balance, and ${pct(usda.annual)} a year for the life of the loan.`,
    `- Debt ratio: ${pct(usda.housingRatio)} for housing and ${pct(usda.debtRatio)} in all. ${usda.termYears}-year loans only.`,
    cite(usda),
  ],
  jumbo: () => [
    '- For loans above the local conforming limit.',
    `- Typical terms: ${pct(1 - jumbo.maxLtv)} down, a score of ${jumbo.minScore} or more, and a debt ratio up to ${pct(jumbo.debtRatioCap)}. Each lender sets its own.`,
    `${cite(jumbo)}`,
  ],
  cash: () => ['- No loan, so no rate, debt-ratio rules or mortgage insurance. The price is limited by cash after closing costs and reserves.'],
}

export const programGuide = (id: ProgramId) => [`# ${PROGRAM_NAMES[id]}`, `Rules as of ${RULES.asOf}, for a one-unit home the buyer will live in.`, '', ...GUIDES[id]()].join('\n')

/** `retrieved`: the day the insurance index was fetched, which the Bureau of Labor Statistics wants to see. */
export const methodology = (retrieved: string) => `# How these numbers are made

The highest price is worked out with formulas, not by trying prices. Some of the numbers in them are estimates. For every loan type and every down payment, three things cap the price: income (the lender's debt ratio), cash (down payment, closing costs and reserves) and the local loan limit. The answer is the highest price that passes all three, and "limited_by" names the one that stopped it.

## What goes in
- Mortgage rates: the CFPB's Average Prime Offer Rate, published weekly for well-qualified borrowers. It is adjusted for loan type, score and down payment. A rate the user gives is used as is.
- Property tax: what a new buyer would pay. In most states this is the typical bill over the typical value in the Census survey, for the city or ZIP code itself where enough homes were surveyed, and otherwise for its county. In CA, FL, MI, OK, NM, AR and MD taxes reset at sale, so state tax records are used instead, with each town's own rate in MI and MD. In other counties where the typical bill is over the $10,000 a year the survey counts to, the county's rate is our own calculation from the state's rates by town in NJ and NY, the city's own in Falls Church, VA, and our own rough estimate from the survey in Manhattan and Suffolk County, NY. Most cities and ZIP codes there still have a figure of their own from the survey. For Manhattan and Suffolk County, NY, it is our own rough estimate from the survey.
- Home insurance: county premiums from the 2025 Census survey, moved to today with a producer price index of the Bureau of Labor Statistics (retrieved ${retrieved}) and scaled by home value and type. ${INSURANCE_INDEX.notice} Real quotes for one address commonly run from about 0.6 to 1.2 times this.
- Closing costs: average title fees by state (${Object.keys(closing.counties).length} counties far from their state's have their own, and so has the rest of ${listed(Object.keys(closing.elsewhere))}), average lender fees by loan type, typical recording fees for a deed and a mortgage, prepaid tax and insurance, and the taxes buyers pay on the sale and on the mortgage. Someone who pays cash records only the deed, so a little too much is counted for them. The title insurance in them is the lender's policy at its full price. Buyers pay less where the seller buys the owner's policy, as is usual in Texas. Buyers pay such taxes in ${taxing.length} states, counting DC, in ${townTaxes.towns.filter((t) => t.deed !== 0).length} towns with a tax of their own, and in four counties of Massachusetts, Oregon and Washington. Where buyer and seller usually split a tax, half is counted.
- Taxes that jump: New York's on homes of ${usd(NY.whole[0][0])} or more is ${tax(NY.whole[0][1])} of the whole price, and up to ${tax(manhattan.whole.at(-1)![1])} in New York City, where the tax on the mortgage goes from ${tax(manhattan.loan)} to ${tax(manhattan.loanFrom[1])} at ${usd(manhattan.loanFrom[0])}. Washington, DC goes from ${tax(DC.whole[0][1])} to ${tax(DC.whole[1][1])} at ${usd(DC.whole[1][0])}. Each price is checked on both sides of such a line.
- Mortgage insurance on conventional loans, and what score and down payment do to the rate: our own estimates, not an insurer's or a lender's price list. A real quote can be a good deal higher or lower.
- Loan limits: ${loanLimits.year} FHFA and HUD limits by county. ${loanLimits.notice}
- Reserves: months of full housing payment that must be left after closing.

## What is left out
- Two-to-four-unit homes, second homes, rentals and manufactured homes.
- Income limits by county, residual income tests, and each lender's own extra rules.
- Flood insurance, special assessments and supplemental tax bills.
- Lower transfer taxes for first-time buyers, except in Washington, DC, where the income limit for one person is used. Maryland, Delaware and some resort towns have them too.
- Owner's title insurance, which is optional.
- Income tax effects, maintenance and the cost of selling.

## How far to trust it
Local tax, home insurance and closing costs are estimates. So are mortgage insurance and the rate adjustment on conventional loans. When the user has a real tax bill, home insurance quote or rate quote, send it: it replaces the estimate. Results are for planning, and are not a loan offer or financial advice.

Loan rules by type: ${Object.keys(GUIDES).map((id) => `mortgage://programs/${id}`).join(', ')}.
Rules checked ${RULES.asOf}.
`
