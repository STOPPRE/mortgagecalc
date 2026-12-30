import { closedTo } from './blocked'
import { brokenRules } from './explain'
import type { Check } from './home'
import type { Place } from './place'
import type { ProgramId } from './programs'
import type { RatesByTerm } from './rates'
import { evaluateHome, type HomeAnswer, type Scenario } from './scenario'
import { RANGES } from './validate'
import { roundNeeds } from './ways'

/** The down payment to show when someone names a loan but not an amount, in percent. */
export const usualDown = (program: Scenario['program']): number =>
  ({ best: 20, conventional: 20, jumbo: 20, fha: 3.5, va: 0, usda: 0, cash: 100 } satisfies Record<'best' | ProgramId, number>)[program]

/** Which of the two amounts nobody gave. */
export interface Unknown { income: boolean; cash: boolean }

/**
 * "What would I need to earn?" Fills in the income or cash a buyer didn't give with the least that buys
 * this home, so everything else can be shown for a purchase that works. null = no amount is enough.
 */
export function fillUnknowns(s: Scenario, unknown: Unknown, place: Place, rates: RatesByTerm, price: number): Scenario | null {
  const needs = (x: Scenario) => roundNeeds(evaluateHome(x, place, rates, price).needs)
  const fill = (x: Scenario): Scenario | null => {
    const out = { ...x }
    if (unknown.income) {
      // Zero income opens every loan that has an income ceiling, and the amount needed doesn't depend on it.
      const { income } = needs({ ...out, annualIncome: 0, cash: unknown.cash ? RANGES.cash.max : s.cash })
      if (income === null) return null
      out.annualIncome = income
    }
    if (unknown.cash) {
      const { cash } = needs({ ...out, cash: 0 })
      if (cash === null) return null
      out.cash = cash
      // Beside it stands a down payment in whole dollars. Another loan can just fit too, with one that has cents, and a dollar more makes room for it.
      const { loan, down } = evaluateHome(out, place, rates, price).best!.position!
      if (loan && x.down.kind === 'best' && !Number.isInteger(down)) out.cash++
    }
    return out
  }
  // With nothing to choose a down payment by, start from the usual one. A pricey home can need more: loans have a size limit.
  if (!unknown.income || !unknown.cash || s.down.kind !== 'best' || s.program === 'cash') return fill(s)
  for (let percent = usualDown(s.program); percent < 100; percent = Math.floor(percent) + 1) {
    const filled = fill({ ...s, down: { kind: 'percent', value: percent } })
    if (filled) return filled
  }
  return null
}

/** What stands in the way of a home that doesn't fit, a sentence each. An amount nobody gave can't be too low, so those don't count. */
export function inTheWay(s: Scenario, unknown: Unknown, place: Place, rates: RatesByTerm, answer: HomeAnswer): string[] {
  const { best } = answer
  if (!best) return [closedTo(s, place, rates, answer.price, answer)!]
  const counts = ({ rule }: Check) => (rule === 'cash' ? !unknown.cash : rule === 'frontRatio' || rule === 'backRatio' ? !unknown.income : true)
  const broken = brokenRules({ ...best, checks: best.checks.filter(counts) }, s)
  return broken.length ? broken : ['No amount works with the other numbers as given.']
}
