import {
  areaNotes, aSum, capital, closingSource, DEFAULT_SCENARIO, HOME_TYPES, insuranceReadsLow, inWords, paysCash, placeName, placeOf, RULES, usd, type Area, type Place,
  type Scenario, type Unknown, type Position,
} from '@/engine'
import { getMarket, type Market } from '@/server/market'
import { getArea, resolvePlace } from '@/server/places'
import type { Purchase } from './inputs'
import type { Given } from './view/contract'

/** A problem the agent can fix. The message says what to send instead. */
export class Fixable extends Error {}

export interface Assumption {
  field: string
  value: string | number | boolean
  source: string
  as_of?: string
  /** Comparisons only: the scenarios it was used for, when not all of them. */
  applies_to?: string[]
}

/** Everything a tool needs to answer: what was said, what was assumed, and the local and market numbers. */
export interface Context {
  scenario: Scenario
  area: Area
  place: Place
  market: Market
  assumptions: Assumption[]
  notes: string[]
}

const VA = { none: 'none', first_use: 'first', later_use: 'later', fee_exempt: 'exempt' } as const

export function findArea(text: string | undefined): Area {
  if (text === undefined) return getArea('us')!
  const found = resolvePlace(text)
  if (found.area) return found.area
  if (!found.suggestions.length) {
    throw new Fixable(`No US place matches "${text}". Send a city with its state ("Austin, TX"), a county ("Travis County, TX"), a 5-digit ZIP code or a state. Not every town and township is listed: its ZIP code or county works for all of them.`)
  }
  const list = found.suggestions.map((m) => `"${m.label}"${m.label.includes(m.detail) || m.detail.endsWith('average') ? '' : ` (${m.detail})`}`).join(', ')
  throw new Fixable(`"${text}" could be more than one place, or is not in the data. Did you mean ${list}?`)
}

const DEFAULT = 'Default'

export async function understand(p: Purchase): Promise<Context> {
  if (p.down_payment_percent !== undefined && p.down_payment_usd !== undefined) {
    throw new Fixable('Send down_payment_percent or down_payment_usd, not both.')
  }
  if (p.property_tax_percent !== undefined && p.property_tax_annual_usd !== undefined) {
    throw new Fixable('Send property_tax_percent or property_tax_annual_usd, not both.')
  }
  const [bill, home] = [p.property_tax_annual_usd, p.home_price_usd]
  if (bill && home && (bill < 25 || bill > home / 10)) {
    throw new Fixable(`property_tax_annual_usd is the bill for a whole year, in dollars. ${usd(bill)} can't be right for ${aSum(usd(home))} home. For a percentage, send property_tax_percent.`)
  }
  const area = findArea(p.location)
  const market = await getMarket()
  const place = placeOf(area, market.insuranceIndex)
  const assumptions: Assumption[] = []
  const notes: string[] = []
  const assume = (field: string, value: Assumption['value'], source = DEFAULT, as_of?: string) =>
    assumptions.push({ field, value, source, ...(as_of ? { as_of } : {}) })

  const program = p.loan_program ?? 'best'
  // Asking for a VA or USDA loan says the buyer believes they can get one.
  const va = p.va_benefit ?? (program === 'va' ? 'first_use' : 'none')
  const rural = p.usda_rural_area ?? program === 'usda'
  const d = DEFAULT_SCENARIO
  const taxPercent = p.property_tax_annual_usd !== undefined && p.home_price_usd ? (p.property_tax_annual_usd / p.home_price_usd) * 100 : p.property_tax_percent
  const scenario: Scenario = {
    annualIncome: p.annual_income_usd ?? 0, monthlyDebts: p.monthly_debts_usd ?? 0, cash: p.cash_available_usd ?? 0,
    creditScore: p.credit_score ?? d.creditScore, firstTimeBuyer: p.first_time_buyer ?? false, va: VA[va], usdaArea: rural,
    homeType: p.home_type ?? d.homeType, debtLimitPercent: p.max_debt_to_income_percent ?? d.debtLimitPercent,
    reserveMonths: p.reserve_months ?? d.reserveMonths, termYears: p.term_years ?? d.termYears, program,
    down: p.down_payment_percent !== undefined ? { kind: 'percent', value: p.down_payment_percent }
      : p.down_payment_usd !== undefined ? { kind: 'dollars', value: p.down_payment_usd } : { kind: 'best' },
    ratePercent: p.interest_rate_percent ?? null, propertyTaxPercent: taxPercent ?? null,
    insurancePerYear: p.home_insurance_annual_usd ?? null, closingPercent: p.closing_cost_percent ?? null, pointsPercent: 0, hoaPerMonth: p.hoa_monthly_usd ?? 0,
    floridaResident: p.florida_resident ?? false,
  }
  const borrows = !paysCash(scenario, p.home_price_usd)

  if (p.location === undefined) assume('location', 'US averages')
  if (p.monthly_debts_usd === undefined) assume('monthly_debts_usd', 0)
  if (p.credit_score === undefined) assume('credit_score', d.creditScore)
  if (p.first_time_buyer === undefined) assume('first_time_buyer', false, 'Default. True allows 3% down on a conventional loan')
  if (p.va_benefit === undefined && program === 'va') assume('va_benefit', va, 'Assumed, because a VA loan was asked for')
  if (p.usda_rural_area === undefined && program === 'usda') {
    assume('usda_rural_area', true, 'Assumed, because a USDA loan was asked for. Check the address at eligibility.sc.egov.usda.gov')
  }
  if (p.max_debt_to_income_percent === undefined) assume('max_debt_to_income_percent', d.debtLimitPercent)
  if (p.reserve_months === undefined) assume('reserve_months', d.reserveMonths)
  if (p.term_years === undefined && borrows) assume('term_years', d.termYears)
  if (p.interest_rate_percent === undefined && borrows) {
    assume('interest_rate_percent', round(market.byTerm[p.term_years ?? d.termYears] * 100, 3),
      `Market average: ${market.source}. A loan's own rate differs by its kind and, on conventional loans, by our own estimate of what score, down payment, loan size and a condo do`, market.weekOf)
  }
  if (p.home_type === undefined) assume('home_type', d.homeType)
  if (p.hoa_monthly_usd === undefined) assume('hoa_monthly_usd', 0)
  if (p.florida_resident === undefined && area.residentTax) assume('florida_resident', false)

  if (program === 'cash' && scenario.down.kind !== 'best') notes.push('Paying cash means the whole price is paid at closing, so the down payment that was sent is not used.')
  if (market.stale) notes.push(`The newest rate available is from the week of ${market.weekOf}, so check it against a current quote.`)
  if (p.home_type === 'condo' && !p.hoa_monthly_usd) {
    notes.push(`Condos nearly always have monthly dues, and none were given.${area.dues ? ` Owners who pay dues in ${inWords(area.county ?? area.label)} pay a median of $${area.dues} a month.` : ''}`)
  }
  for (const n of areaNotes(area, p.florida_resident)) {
    if (n.topic === 'tax' && (p.property_tax_percent !== undefined || p.property_tax_annual_usd !== undefined)) continue
    if (n.topic === 'insurance' && p.home_insurance_annual_usd !== undefined) continue
    if (n.topic === 'closing' && p.closing_cost_percent !== undefined) continue
    if (n.topic === 'place' && p.location === undefined) continue
    notes.push(n.text)
  }
  if (area.taxBasis === 'reset' && p.property_tax_annual_usd !== undefined) {
    notes.push(`Make sure that tax bill is for a new owner. In ${area.state} a home is re-taxed near its sale price, so the seller's bill can be far lower.`)
  }

  return { area, place, market, assumptions, notes, scenario }
}

/** What the interactive view needs to take over from here. */
export const viewOf = ({ scenario, area, market: { weekOf, byTerm, insuranceIndex, insuranceIndexFrom: { retrieved } } }: Context, price: number | null, unknown?: Unknown): Given =>
  ({ scenario, area, market: { weekOf, byTerm, insuranceIndex, retrieved }, price, ...(unknown?.income || unknown?.cash ? { unknown } : {}) })

export const round = (n: number, digits = 2) => Number(n.toFixed(digits))

/** The local cost estimates behind a price, for the assumptions list. */
export function assumeCosts(c: Context, p: Purchase, price: number, monthly: { propertyTax: number; homeInsurance: number }, closing: number, borrows: boolean) {
  const where = placeName(c.area)
  if (p.property_tax_percent === undefined && p.property_tax_annual_usd === undefined) {
    c.assumptions.push({
      field: 'property_tax_percent', value: round((monthly.propertyTax * 1200) / price, 3),
      source: `Estimate for a new buyer in ${inWords(c.area.taxFrom ?? c.area.label)}, ${c.area.taxOver ? 'the lowest rate that fits the Census survey' : 'from Census survey or official tax rates'}`,
    })
  }
  if (p.home_insurance_annual_usd === undefined) {
    c.assumptions.push({
      field: 'home_insurance_annual_usd', value: Math.round(monthly.homeInsurance * 12),
      source: `Estimate for a ${HOME_TYPES[c.scenario.homeType].label.toLowerCase()} in ${where}, from Census survey premiums moved to today's prices`,
    })
    if (insuranceReadsLow(c.place, price)) c.notes.push(`The insurance estimate starts from a typical home in ${inWords(c.area.county ?? c.area.label)}. ${capital(aSum(usd(price)))} home is worth far more, so for that one it probably reads low.`)
  }
  if (p.closing_cost_percent === undefined) {
    c.assumptions.push({ field: 'closing_cost_percent', value: round((closing / price) * 100), source: closingSource(c.area, borrows) })
  }
}

/** What a loan at this share of income for housing and debts counts on. Without any income there is no share. */
export function ratioNotes(program: string, backRatio: number): string[] {
  const { va, fha } = RULES
  const notes: string[] = []
  /** As answers show it: a purchase right at a limit can be half a cent over it. */
  const shown = round(backRatio * 100)
  if (shown === Infinity) return notes
  if (program === 'va' && shown > va.guideDebtRatio * 100) notes.push(`VA lenders look harder at debt ratios above ${va.guideDebtRatio * 100}%, and check leftover income as well. The ${va.debtRatioCap * 100}% cap used here is this tool's assumption, not a VA rule.`)
  if (program === 'fha' && shown > fha.guideDebtRatio * 100) notes.push(`FHA approval above a ${fha.guideDebtRatio * 100}% debt ratio depends on the lender's software. The ${fha.debtRatioCap * 100}% cap used here is this tool's assumption, not a HUD rule.`)
  return notes
}

/** Loan programs whose real-world approval depends on more than this tool can see. */
export function programNotes(program: string, { backRatio, monthly }: Pick<Position, 'backRatio' | 'monthly'>, scenario: Scenario): string[] {
  const notes = ratioNotes(program, backRatio)
  if (program === 'conventional' && monthly.mortgageInsurance > 0) notes.push('Mortgage insurance on a conventional loan is our own estimate here, not a quote.')
  if (program === 'jumbo') notes.push('Each lender sets its own jumbo terms. This uses typical ones: 20% down, a 43% debt ratio and a 700 score.')
  if (scenario.firstTimeBuyer && program === 'conventional') notes.push('First-time buyers who earn no more than their area\'s median income can have conventional pricing fees waived, which would lower the rate a little. Ask the lender.')
  return notes
}
