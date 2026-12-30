import { asides, countsHousehold } from './cautions'
import { incomeEnds } from './explain'
import { usd } from './format'
import type { Place } from './place'
import { shiftMarket, type RatesByTerm } from './rates'
import { evaluate, type Offer, type Scenario } from './scenario'

/** One change to one input, and what it does to the highest price. */
export interface Lever {
  id: string
  /** Complete on its own: "Save $10,000 more". */
  label: string
  /** What it makes of a buyer's numbers. "$10,000 more" is more than they have by then, because a list can be a moment behind someone who types. */
  change: (now: Scenario) => Partial<Scenario>
  /** Reaches further by leaving the buyer less slack, not by improving their position. */
  riskier?: boolean
  price: number
  gain: number
  /** The loan that reaches this price. null = none does. */
  at: Offer | null
  /** Why it lowers the price, when it does. Or what the gain counts on, where not everyone gets it. */
  because?: string
}

/** Credit scores where pricing actually improves. */
const SCORE_STEPS = [500, 580, 600, 620, 640, 660, 680, 700, 720, 740, 760, 780]

/** The changes worth testing for this buyer. Only ones that are possible: no "pay off debt" without debt. */
export function possibleLevers(s: Scenario, rates: RatesByTerm): Omit<Lever, 'price' | 'gain' | 'at' | 'because'>[] {
  const out: ReturnType<typeof possibleLevers> = [
    { id: 'income', label: 'Earn $10,000 more a year', change: ({ annualIncome }) => ({ annualIncome: annualIncome + 10_000 }) },
    { id: 'cash', label: 'Save $10,000 more', change: ({ cash }) => ({ cash: cash + 10_000 }) },
  ]
  if (s.monthlyDebts > 0) {
    const cut = Math.min(300, s.monthlyDebts)
    out.push({ id: 'debts', label: `Clear ${usd(cut)} a month of debt`, change: ({ monthlyDebts }) => ({ monthlyDebts: Math.max(0, monthlyDebts - cut) }) })
  }
  const lower = ({ ratePercent, termYears }: Scenario) => Math.round(((ratePercent ?? rates[termYears] * 100) - 0.5) * 1000) / 1000
  if (lower(s) > 0) out.push({ id: 'rate', label: 'Get a rate half a point lower', change: (now) => ({ ratePercent: Math.max(0, lower(now)) }) })
  const nextScore = SCORE_STEPS.find((x) => x > s.creditScore)
  if (nextScore && s.ratePercent === null) out.push({ id: 'score', label: `Raise your credit score to ${nextScore}`, change: () => ({ creditScore: nextScore }) })
  if (s.debtLimitPercent < 43) out.push({ id: 'limit', label: 'Stretch to 43% of income', change: () => ({ debtLimitPercent: 43 }), riskier: true })
  if (s.reserveMonths > 2) out.push({ id: 'reserves', label: 'Keep 2 months in reserve', change: () => ({ reserveMonths: 2 }), riskier: true })
  if (s.termYears < 30) out.push({ id: 'term', label: 'Switch to a 30-year loan', change: () => ({ termYears: 30, ratePercent: null }) })
  if (s.hoaPerMonth > 0) out.push({ id: 'hoa', label: 'Pick a home with no HOA', change: () => ({ hoaPerMonth: 0 }) })
  if (s.down.kind !== 'best') out.push({ id: 'down', label: 'Let the best down payment be chosen', change: () => ({ down: { kind: 'best' } }) })
  return out
}

/** Every lever re-solved from scratch, biggest gain first. Ones that add nothing stay in: that is news too. One that lowers the price only does with a reason. */
export function rankLevers(s: Scenario, place: Place, rates: RatesByTerm): Lever[] {
  const today = evaluate(s, place, rates).best
  const now = today?.price ?? 0
  return possibleLevers(s, rates)
    .map((lever) => {
      const next = { ...s, ...lever.change(s) }
      // A half-point drop is a market move: shift every program by the same amount instead of overriding one rate.
      const then = lever.id === 'rate' && s.ratePercent === null ? evaluate(s, place, shiftMarket(rates, -0.005)).best : evaluate(next, place, rates).best
      const price = then?.price ?? 0
      // Nothing else a buyer can improve ever makes a home cost more.
      const ends = price < now && lever.id === 'income' ? incomeEnds(s, place, 10_000) : null
      const larger = price > now && countsHousehold(then!.program, next) && !countsHousehold(today?.program ?? null, s)
      const because = ends ? `${ends.what === 'the USDA loan' ? 'USDA loans stop' : 'The lower tax for first-time buyers here stops'} at an income of ${usd(ends.line)}.`
        : larger ? 'In most counties, USDA loans at that income are only for households of five or more.' : undefined
      return { ...lever, price, gain: price - now, at: then, ...(because ? { because } : {}) }
    })
    .filter(({ gain, because }) => gain >= 0 || because)
    .sort((a, b) => b.gain - a.gain)
}

/** What goes for the loans that these changes lead to, beside what was `said` already. A change that counts on a larger household says so itself. */
export const leverAsides = (s: Scenario, levers: Lever[], said: string[]) =>
  asides(s, levers.flatMap(({ gain, because, at }) => (gain > 0 && !because && at!.position!.loan ? [at!] : [])), said)
