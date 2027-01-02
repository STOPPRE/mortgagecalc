'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { INSURANCE_INDEX, percent, RULES, share } from '@/engine'
import type { Market } from '@/server/market'
import { dayName, monthName, weekName } from './words'

const ASK = [
  'We make $140,000 and have $90,000 saved. What could we pay in Denver?',
  'We found a $425,000 house in Austin. What would it take?',
  'Which counties in Ohio have the most homes we could buy?',
]

const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="link" href={href} target="_blank" rel="noreferrer">{children}</a>

/** How an assistant can use the same calculator, where every number comes from, and what is left out. */
export function About({ market, surveyYears }: { market: Market; surveyYears: string }) {
  const [address, setAddress] = useState('/api/mcp')
  const [copied, setCopied] = useState(false)
  useEffect(() => setAddress(`${location.origin}/api/mcp`), [])
  useEffect(() => {
    if (!copied) return
    const wait = setTimeout(() => setCopied(false), 4_000)
    return () => clearTimeout(wait)
  }, [copied])

  const from: [string, ReactNode][] = [
    ['Mortgage rates', <><Out href={market.sourceUrl}>CFPB Average Prime Offer Rate</Out>, {percent(market.byTerm[30])} for 30 years in the week of {weekName(market)}. It comes out weekly and describes well-qualified borrowers, so your own quote will differ.{market.stale && ` This one is ${market.ageDays} days old.`}</>],
    ['Property tax', <>Our own calculation from the <Out href="https://www.census.gov/programs-surveys/acs">Census Bureau’s survey</Out>, {surveyYears.replace('-', ' to ')}: the typical bill over the typical value. In seven states where taxes reset at a sale, state tax records instead. For other counties where the typical bill is over the $10,000 a year the survey counts to, we use the state’s rates by town in New Jersey and New York, the city’s own in Falls Church, Virginia, a rough estimate for Suffolk County, and for Manhattan the lowest rate that fits such a bill.</>],
    ['Home insurance', <>County premiums from the same survey, moved to {monthName(market.insuranceIndexFrom.month)} with a <Out href="https://www.bls.gov/ppi/">Bureau of Labor Statistics</Out> price index, retrieved {dayName(market.insuranceIndexFrom.retrieved)}. {INSURANCE_INDEX.notice} Quotes for one address often run from 0.6 to 1.2 times this.</>],
    ['Home values', <>What owners told the Census Bureau their home would sell for, brought to 2025 with its newest one-year survey.</>],
    ['Loan rules', <><Out href={RULES.loanLimits.sourceUrl}>FHFA and HUD limits for {RULES.loanLimits.year}</Out>, with Fannie Mae, HUD, VA and USDA rules as of {dayName(RULES.asOf)}. HUD names a highest debt limit only for loans its software doesn’t approve, 43% to 50% of income, and the VA names none. The {share(RULES.fha.debtRatioCap)} used here is our own assumption. Jumbo terms are typical ones, since each lender sets its own.</>],
    ['Mortgage insurance', <>Mortgage insurance on conventional loans, and what your score and down payment do to their rate, are our own estimates, not a price list. A real quote can be a good deal higher or lower. The insurance starts from <Out href={RULES.pmi.sourceUrl}>federal records of 2025 home loans</Out>, and what a lower score adds follows the <Out href="https://www.ecfr.gov/current/title-12/section-1240.33">capital rule for Fannie Mae and Freddie Mac</Out>. The rate follows the same rule, set to two fees named in a <Out href={RULES.pricingFees.sourceUrl}>report to Congress</Out>.</>],
    ['Closing costs', <>Average fees from the same loan records: lenders’ by kind of loan, and title fees for your state, your part of it or your county (the US average without a place, and in Puerto Rico). Then typical recording fees, the taxes that states, counties and towns publish for buyers, and what is paid ahead: a year of insurance and, with a loan, {RULES.closing.prepaidMonths.escrowInsurance} more months of it and {RULES.closing.prepaidMonths.escrowTax} months of property tax. With a loan, the title insurance in them is the lender’s policy at its full price. You pay less where the seller buys a policy for you, as is usual in Texas.</>],
    ['Past rates', <><Out href="https://www.fhfa.gov/data/monthly-interest-rate-survey">FHFA’s monthly survey</Out> through 2016, and the CFPB rate since.</>],
  ]

  return (
    <div className="mt-14 grid gap-x-16 gap-y-12 border-t border-rule pt-10 lg:mt-20 lg:grid-cols-2 lg:pt-14">
      <section aria-labelledby="assistants" className="min-w-0" data-testid="assistants">
        <h2 id="assistants" className="title">Ask Claude to do this for you</h2>
        <p className="mt-2 max-w-[60ch] leading-relaxed">
          Claude and other assistants can use this same calculator, for now only with a Google account on our list. In Claude, open Customize, then Connectors, choose “Add custom connector”, paste this address and sign in:
        </p>
        <div className="mt-3 flex max-w-[34rem] rounded-[5px] border border-line bg-sheet">
          <code className="min-w-0 flex-1 select-all self-center px-3 py-2 text-[0.9375rem] [overflow-wrap:anywhere]" data-testid="mcp-address">
            {/* On a phone it takes two lines, split where an address has its joints. */}
            {address.split(/(?<![:/])(?=[./])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}
          </code>
          <button type="button" className="min-h-11 border-l border-line px-4 font-medium text-accent hover:bg-board" onClick={() => navigator.clipboard.writeText(address).then(() => setCopied(true), () => {})}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <h3 className="mt-6 font-medium">Then ask things like</h3>
        <ul className="mt-2 max-w-[60ch] space-y-2.5">{ASK.map((q) => <li key={q} className="border-l-2 border-accent pl-3.5 leading-snug">{q}</li>)}</ul>

        <h2 className="mt-12 title">What this leaves out</h2>
        <p className="mt-2 max-w-[60ch] leading-relaxed">
          Upkeep, flood insurance, owner’s title insurance (which is optional), special assessments, income tax effects, county income limits and each lender’s own extra rules. It covers one-unit homes you would live in, not rentals, two-to-four-unit homes or manufactured homes.
        </p>
        <p className="mt-3 max-w-[60ch] leading-relaxed">It is for planning. It is not a loan offer or financial advice.</p>
        <p className="mt-3 max-w-[60ch] leading-relaxed">Your income, debts and savings never leave this browser. Only what you type in the place box is looked up.</p>
      </section>
      <section aria-labelledby="sources" className="min-w-0">
        <h2 id="sources" tabIndex={-1} className="scroll-mt-6 title focus:outline-none">Where the numbers come from</h2>
        <p className="mt-2 max-w-[60ch] leading-relaxed">{RULES.loanLimits.notice}</p>
        <dl className="mt-3">
          {from.map(([name, text]) => (
            <div key={name} className="grid gap-x-6 border-t border-rule py-3 sm:grid-cols-[9rem_1fr]">
              <dt className="font-medium">{name}</dt>
              <dd className="leading-relaxed">{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
