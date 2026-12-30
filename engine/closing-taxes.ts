import table from '../data/closing-taxes.json'
import { inWords, listed, usd } from './format'
import type { DeedTaxes, Place } from './place'
import { RULES } from './rules'

/**
 * What buyers pay in taxes on the sale and on the mortgage. data/closing-taxes.json has the states and counties,
 * data/closing-taxes-towns.json the towns, which the server adds to a place. The first of them says what each field means.
 */
export interface ClosingTax {
  /** Whose tax it is, when that is not the county or state. */
  name?: string
  /** What it is called there. Otherwise it is a transfer tax. */
  kind?: string
  payer?: 'half' | 'open'
  deed?: number | [percent: number, over: number][]
  whole?: [from: number, percent: number][]
  exemptTo?: number
  loan?: number
  loanFrom?: [from: number, percent: number]
  fee?: number
  firstTime?: { income: number } & Pick<ClosingTax, 'deed' | 'whole'>
  /** The first part of the price is taxed less for people who will live in the home, as we assume. */
  owner?: true
  /** One more thing buyers should know. */
  note?: string
}

/** The part of an Area that decides these taxes. */
export interface TaxedPlace {
  fips: string | null
  state: string | null
  /** Set where a town taxes buyers at its own rate. */
  closingTax?: ClosingTax
  /** Towns that do so in this county or ZIP code, but are not counted. The largest first. */
  closingTowns?: string[]
}

const { recordingFee, states, counties } = table as unknown as { recordingFee: number; states: Record<string, ClosingTax>; counties: Record<string, ClosingTax | string> }
const { averageTax } = RULES.closing
const titleFees = RULES.closing as unknown as Record<'settlement' | 'counties' | 'elsewhere', Record<string, number[]>>

const inCounty = (fips: string | null): ClosingTax | undefined => {
  const row = counties[fips ?? '']
  return typeof row === 'string' ? inCounty(row) : row
}
/** Without a place, and for Puerto Rico, what buyers pay on average across the country. */
const isKnown = (state: string | null): state is string => state !== null && state in states
const taxesIn = ({ state, fips, closingTax }: TaxedPlace): ClosingTax => (isKnown(state) ? { ...states[state], ...inCounty(fips), ...closingTax } : averageTax)

/** 1.45 -> 0.0145, without the crumbs of a division. */
const fraction = (percent: number) => Math.round(percent * 1e6) / 1e8
const partsOf = (deed: ClosingTax['deed'] = 0): [percent: number, over: number][] => (typeof deed === 'number' ? [[deed, 0]] : deed)

/** Taxes on the price, in the solver's terms. */
function onPrice({ deed, whole = [], exemptTo = Infinity }: ClosingTax): DeedTaxes {
  const parts = partsOf(deed)
  const reached = (price: number) => whole.filter(([from]) => from <= price).pop()?.[1] ?? 0
  const always = parts.reduce((sum, [percent, over]) => sum + (over ? 0 : percent), reached(0))
  // What `deed` leaves out, taxed after all.
  const flat = parts.reduce((sum, [percent, over]) => sum + fraction(percent) * over, 0)
  const lines = Array.from(new Set([...whole.map(([from]) => from), exemptTo + 1])).filter((from) => from > 0 && from < Infinity).sort((a, b) => a - b)
  return {
    transfer: [{ rate: fraction(always), exempt: 0 }, ...parts.filter(([, over]) => over).map(([percent, over]) => ({ rate: fraction(percent), exempt: over }))],
    ...(lines.length ? { steps: lines.map((from) => ({ from, rate: fraction(reached(from) - reached(0)), ...(from > exemptTo ? { flat } : {}) })) } : {}),
  }
}

/** Everything a buyer pays in taxes at closing in one place. */
export function taxesOf(area: TaxedPlace): Omit<Place['closing'], 'settlement' | 'settlementRate'> {
  const { loan = 0, loanFrom, firstTime, ...tax } = taxesIn(area)
  return {
    ...onPrice(tax),
    ...(loan ? { loan: fraction(loan) } : {}),
    ...(loanFrom ? { loanStep: { from: loanFrom[0], rate: fraction(loanFrom[1] - loan) } } : {}),
    ...(firstTime ? { firstTime: { income: firstTime.income, ...onPrice(firstTime) } } : {}),
  }
}

/** What title companies and others charge, in dollars and percent of the loan, and where that is the average. Some counties have their own, and then so does the rest of the state. */
function feesIn({ fips, state }: TaxedPlace): { fees: number[]; where: string } {
  const { settlement, counties, elsewhere } = titleFees
  if (fips && counties[fips]) return { fees: counties[fips], where: 'this county' }
  if (fips && state && elsewhere[state]) return { fees: elsewhere[state], where: `this part of ${state}` }
  return state && settlement[state] ? { fees: settlement[state], where: state } : { fees: settlement.US, where: 'the US' }
}

/** Title, settlement, recording and taxes for one place. */
export function closingOf(area: TaxedPlace): Place['closing'] {
  // Title and settlement fees are part dollars, part a share of the loan.
  const { fees: [fixed, percent] } = feesIn(area)
  return { settlement: fixed + recordingFee + (taxesIn(area).fee ?? 0), settlementRate: fraction(percent), ...taxesOf(area) }
}

// ---- In words ----

/** Where the closing-cost estimate comes from. Someone who pays cash has no lender, owes no tax on a mortgage and pays no property tax ahead. */
export function closingSource(area: TaxedPlace & { label: string }, borrows = true): string {
  const prepaid = borrows ? 'prepaid tax and insurance' : 'a year of insurance'
  if (!isKnown(area.state)) return `Average fees and taxes in the US, and ${prepaid}`
  const { deed, whole, loan } = taxesIn(area)
  // New York's tax on the price starts at $1,000,000 and Santa Fe's is on the part above $1,029,000, so without a tax on the mortgage there may be none.
  const which = (borrows && loan) || whole?.[0][0] === 0 || partsOf(deed).some(([percent, over]) => percent && !over) ? 'the' : 'any'
  return `Average title fees in ${feesIn(area).where}, ${borrows ? 'average US lender fees, ' : ''}typical recording fees, ${deed || whole || (borrows && loan) ? `${which} taxes buyers pay in ${inWords(area.label)}, ` : ''}and ${prepaid}`
}

const pct = (percent: number) => `${Number(percent.toFixed(4))}%`
/** "over $400,000" where a line ends in 001, and "from $400,000". */
const line = (from: number) => (from % 1_000 === 1 ? `above ${usd(from - 1)}` : `from ${usd(from)}`)

function priceWords({ deed, whole = [], exemptTo }: ClosingTax): string {
  const [first, ...more] = whole
  const [[percent, over], next, third] = partsOf(deed)
  if (first && !percent) {
    const start = `${pct(first[1])} of the price${first[0] ? ` ${line(first[0])}` : ''}`
    return more.length ? `${start}, or ${listed(more.map(([from, percent]) => `${pct(percent)} ${line(from)}`))}` : start
  }
  if (over) return `${pct(percent)} of the price above ${usd(over)}${exemptTo ? `, or of all of it when that is more than ${usd(exemptTo)}` : ''}`
  return `${pct(percent)} of the price${next ? `, and ${third ? 'more' : `${pct(next[0])} more`} on the part above ${usd(next[1])}` : ''}${first ? `, plus ${pct(first[1])} of all of it for homes ${line(first[0])}` : ''}`
}
const loanWords = ({ loan = 0, loanFrom }: ClosingTax) => `${pct(loan)} of the loan and any fee added to it${loanFrom ? `, or ${pct(loanFrom[1])} ${line(loanFrom[0])}` : ''}`

/** States whose taxes on buyers are high enough to point out everywhere in them. */
const HIGH = ['DC', 'DE', 'MD', 'NH', 'NY', 'PA', 'VT']

/**
 * What the closing costs in a place count, where taxes are a real part of them, and what they leave out. `typical` is the
 * price of a typical home there.
 */
export function closingNotes(area: TaxedPlace, typical: number): string[] {
  const { closingTax, closingTowns: towns = [], state, fips } = area
  const { name, kind = 'transfer tax', payer, owner, note, firstTime, ...tax } = taxesIn(area)
  const notes: string[] = []
  const average = fips === null && (state === 'MD' || state === 'NY') ? ' on average' : ''
  // New York's tax on the price starts at $1,000,000, so there is a sentence of its own for it below.
  const price = state === 'NY' ? { ...tax, whole: undefined } : tax
  if ((price.deed || price.whole) && (closingTax || HIGH.includes(state ?? '') || partsOf(price.deed)[0][0] >= 1)) {
    const what = `${kind} ${name ? `in ${name}` : 'here'}, ${priceWords(price)}${average}`
    notes.push([
      payer === 'half' ? `Closing costs include half of the ${what}. The seller usually pays the other half.`
        : payer === 'open' ? `Closing costs include the ${what}. The contract decides who pays it, and this counts it for the buyer.`
          : `Closing costs include the ${what}, which buyers pay.`,
      ...(owner ? ['That is the rate for people who will live in the home.'] : []),
      ...(firstTime?.whole ? [`First-time buyers with a yearly income up to ${usd(firstTime.income)} pay ${pct(firstTime.whole[0][1])} on homes up to ${usd(firstTime.whole[1][0] - 1)}.`] : []),
      ...(note ? [note] : []),
    ].join(' '))
  }
  if (state === 'NY') {
    const [from, percent] = tax.whole![0]
    notes.push(`With a mortgage, closing costs include New York’s tax on it, ${loanWords(tax)}${average}. Someone who pays cash or buys a co-op does not owe it.${
      typical * 2 >= from ? ` Homes of ${usd(from)} or more bring another tax, ${tax.whole!.length > 1 ? 'starting at ' : ''}${pct(percent)} of the price.` : ''}`)
  }
  if (towns.length) {
    const some = towns.length > 4 ? [...towns.slice(0, 3), `${towns.length - 3} other towns`] : towns
    notes.push(towns.length === 1 ? `${towns[0]} taxes buyers at its own rate, which is not counted here. Choose the town if the home is there.`
      : `${listed(some)} tax buyers at their own rates, which are not counted here. Choose the town if the home is in one of them.`)
  }
  return notes
}
