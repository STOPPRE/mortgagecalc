import { ANY_RATE, enough, type Requirements } from './home'
import { usd } from './format'
import type { Place } from './place'
import { aLoan, type ProgramId } from './programs'
import { shiftMarket, type RatesByTerm } from './rates'
import { cheapest, evaluateHome, paysCash, type DownPayment, type HomeAnswer, type Scenario } from './scenario'
import type { Position } from './solver'

/** One change that would put a home within reach on its own, with everything else left alone. */
export interface Way {
  id: 'lessDown' | 'moreDown' | 'loan' | 'payCash' | 'income' | 'cash' | 'debts' | 'rate'
  /** Another kind of loan than the one the buyer asked about, or than the one that comes closest with the down payment they typed. */
  loan?: ProgramId
  /** What the number has to become. For the rate: percent, or how far the market must move when no rate was typed. For another loan: what it costs a month. For paying cash: what it takes. */
  to: number
  /** How far that is from today: more income, more cash, less debt, a lower rate. Always positive, and 0 for another loan or paying cash, which take no more than there is. */
  by: number
  /** What to change in the scenario. null for the market rate, which nobody can choose. More cash that also sets the program to cash pays for all of the home. */
  change: Partial<Scenario> | null
}

export interface Ways {
  ways: Way[]
  /** What no amount of would be enough on its own. */
  notEnough: ('income' | 'cash')[]
}

const BEST: DownPayment = { kind: 'best' }

/**
 * The same requirements in round numbers that still work when they are typed back in: whole dollars, and hundredths of a
 * point for the rate. null = no amount is enough, or for debts and the rate also that there is no limit.
 */
export function roundNeeds({ annualIncome, cash, monthlyDebts, rateShift }: Requirements) {
  const up = (n: number | null) => (n === null ? null : Math.ceil(n - 1e-6))
  return {
    income: up(annualIncome), cash: cash === null ? null : enough(cash),
    debts: monthlyDebts === null || monthlyDebts === Infinity ? null : Math.floor(monthlyDebts + 1e-6),
    ratePoints: rateShift === null || rateShift === ANY_RATE ? null : Math.floor(rateShift * 1e4 + 1e-6) / 100,
  }
}

/** Whether paying for all of it is the one way to buy a home today: no loan works, of any kind or with any down payment. */
export const onlyInCash = (s: Scenario, { otherDown, payCash }: HomeAnswer) => payCash !== null && otherDown === null && s.program === 'best'

/** Another down payment that would do, unless it reads the same as the one they typed: less than a dollar away is no advice. */
export const betterDown = ({ down }: Scenario, { otherDown }: HomeAnswer) =>
  (otherDown !== null && down.kind === 'dollars' && Math.round(otherDown) === Math.round(down.value) ? null : otherDown)

/** " with a jumbo loan and 20% down": what a buyer asked for, where something else might do. Empty for one who left it open. */
export function onTheseTerms({ program, down }: Scenario, { otherDown }: HomeAnswer): string {
  if (program === 'cash') return ' without a loan'
  const terms = [
    ...(program === 'best' ? [] : [aLoan(program)]),
    ...(otherDown === null || down.kind === 'best' ? [] : [`${down.kind === 'percent' ? `${down.value}%` : usd(down.value)} down`]),
  ]
  return terms.length ? ` with ${terms.join(' and ')}` : ''
}

/** The smallest change of each kind that makes a home work with any loan the buyer is open to, and any other loan that already would. */
export function waysToReach(s: Scenario, answer: HomeAnswer): Ways {
  const { price, best, offers, needs, otherLoan, payCash, saveForAll } = answer
  if (best?.affordable) return { ways: [], notEnough: [] }
  const { income, cash, debts, ratePoints } = roundNeeds(needs)
  const ways: Way[] = []
  const notEnough: Ways['notEnough'] = []
  const otherDown = betterDown(s, answer)
  if (otherDown !== null && s.down.kind !== 'best') {
    // First, because it takes no more money than the buyer has.
    const typed = s.down.kind === 'percent' ? (price * s.down.value) / 100 : Math.min(s.down.value, price)
    ways.push({
      id: otherDown < typed ? 'lessDown' : 'moreDown', ...(otherLoan && otherLoan !== best?.program && { loan: otherLoan }), to: otherDown, by: Math.abs(otherDown - typed),
      change: { down: { kind: 'dollars', value: otherDown } },
    })
  }
  // Someone who asked about one kind of loan may not know that another one works. Without a loan at all, it is paying cash.
  const others = s.program === 'best' ? [] : offers.filter((o) => o.affordable && o.position!.loan > 0)
  if (others.length) {
    const { program, position } = cheapest(others)
    ways.push({ id: 'loan', loan: program, to: position!.monthly.total, by: 0, change: { program } })
  }
  if (payCash !== null) ways.push({ id: 'payCash', to: enough(payCash), by: 0, change: { program: 'cash', down: BEST } })
  if (income === null) notEnough.push('income')
  else if (income > s.annualIncome) ways.push({ id: 'income', to: income, by: income - s.annualIncome, change: { annualIncome: income } })
  if (cash !== null) {
    if (cash > s.cash) ways.push({ id: 'cash', to: cash, by: cash - s.cash, change: { cash } })
  } else if (saveForAll !== null && (best || s.program === 'best')) {
    // No savings open a loan, but with enough of them nobody needs one. Someone who asked for a loan that is closed to them hears about that instead.
    const all = enough(saveForAll)
    ways.push({ id: 'cash', to: all, by: all - s.cash, change: { cash: all, program: 'cash', down: BEST } })
  } else if (payCash === null) notEnough.push('cash')
  if (debts !== null && debts < s.monthlyDebts) ways.push({ id: 'debts', to: debts, by: s.monthlyDebts - debts, change: { monthlyDebts: debts } })
  if (ratePoints !== null && ratePoints < 0 && !paysCash(s, price)) {
    const own = s.ratePercent
    const to = own === null ? ratePoints : Math.floor((own + ratePoints) * 100 + 1e-6) / 100
    ways.push({ id: 'rate', to, by: own === null ? -ratePoints : own - to, change: own === null ? null : { ratePercent: to } })
  }
  return { ways, notEnough }
}

/** A loan that some amount counts on. `income`: what the buyer then earns, where that is what changes. */
export interface Lent {
  program: ProgramId
  position: Position
  income?: number
}

/** The loan a home takes once something changes. None where it takes no lender. */
function lentWith(s: Scenario, change: Partial<Scenario>, place: Place, rates: RatesByTerm, price: number): Lent[] {
  const { best } = evaluateHome({ ...s, ...change }, place, rates, price)
  return best?.position!.loan ? [{ program: best.program, position: best.position!, ...(change.annualIncome === undefined ? {} : { income: change.annualIncome }) }] : []
}

/** The loan that each way out leads to, which can be another one than the loan that comes closest today. */
export const loansBehind = (s: Scenario, { ways }: Pick<Ways, 'ways'>, place: Place, rates: RatesByTerm, price: number): Lent[] =>
  ways.flatMap(({ change, by }) => lentWith(s, change ?? {}, place, change ? rates : shiftMarket(rates, -by / 100), price))

/** The same for a home that fits: the loans behind the amounts that would still do, such as the least income. */
export function loansAtLimits(s: Scenario, { income, cash, debts, ratePoints }: Partial<ReturnType<typeof roundNeeds>>, place: Place, rates: RatesByTerm, price: number): Lent[] {
  const own = s.ratePercent
  const given = <T,>(amount: T | null | undefined, change: (n: T) => Partial<Scenario>, then = rates) => (amount == null ? [] : lentWith(s, change(amount), place, then, price))
  return [
    ...given(income, (annualIncome) => ({ annualIncome })), ...given(cash, (n) => ({ cash: n })), ...given(debts, (monthlyDebts) => ({ monthlyDebts })),
    ...given(ratePoints, (points) => (own === null ? {} : { ratePercent: own + points }), own === null ? shiftMarket(rates, (ratePoints ?? 0) / 100) : rates),
  ]
}
