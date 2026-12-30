import { leastLoan, paidHow } from './blocked'
import { usd } from './format'
import { enough } from './home'
import type { Place } from './place'
import { aLoan, type ProgramId } from './programs'
import type { RatesByTerm } from './rates'
import { RULES } from './rules'
import { evaluate, evaluateHome, type Answer, type DownPayment, type HomeAnswer, type HomeOffer, type Offer, type Scenario } from './scenario'
import type { Position } from './solver'
import type { Unknown } from './unknowns'
import { roundNeeds, type Lent } from './ways'

/** What can still stop a purchase that passes every rule here, because it isn't in the numbers: the building, the size of the family, or a lender's own minimum. */

/** Smaller mortgages exist, but few lenders make them. A rule of thumb, not a rule. */
export const SMALL_LOAN = 50_000

const APPROVED: Partial<Record<ProgramId, string>> = {
  fha: 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.',
  va: 'VA only lends on condos in a building the VA has approved.',
}

/** USDA's income limit depends on how many people live in the home, which nobody asked. The answer goes by the limit for five to eight. */
export const HOUSEHOLD = `In most counties USDA's income limit is ${usd(RULES.usda.incomeLimit1to4)} a year for one to four people, and ${usd(RULES.usda.incomeLimit5to8)} for five to eight.`
export const countsHousehold = (id: ProgramId | null, s: Scenario) => id === 'usda' && s.annualIncome > RULES.usda.incomeLimit1to4

type Some = <T extends { program: ProgramId }>(offers: T[]) => T[]
/** The loans that need no approval of the building. */
const plain: Some = (offers) => offers.filter((o) => o.program === 'conventional' || o.program === 'jumbo')
const notRural: Some = (offers) => offers.filter((o) => o.program !== 'usda' && o.program !== 'cash')

/**
 * What the buyer has left when only some of the loans can be used, and what they get without a loan. `raise`: what a smaller
 * household has to earn, where the income named for this home would only do for a larger one. Sentences, or empty.
 */
interface Left { others: (start: string, some: Some) => string; cash: string; raise?: () => string }

function cautions(id: ProgramId, { loan }: Position, s: Scenario, { others, cash, raise }: Left): string[] {
  // Every one of these is about a lender.
  if (!loan) return []
  const out: string[] = []
  if (s.homeType === 'condo' && APPROVED[id]) out.push(`${APPROVED[id]} ${others('In any other building', plain)}`)
  const counted = countsHousehold(id, s)
  const smaller = (counted && others('For a smaller household', notRural)) || (raise?.() ?? '')
  if (counted || smaller) out.push(`${HOUSEHOLD} ${smaller}`)
  if (loan < SMALL_LOAN) out.push(`Few lenders make loans under about ${usd(SMALL_LOAN)}. ${cash}`)
  if (id === 'conventional' && s.creditScore < RULES.conventional.usualMinScore) {
    out.push(`Many lenders still want a score of ${RULES.conventional.usualMinScore} for a conventional loan.`)
  }
  return out.map((text) => text.trim())
}

/**
 * What goes for loans that are only named beside the one in use, which has notes of its own (`said`). `income`: what such a
 * loan takes, where nobody said what they earn.
 */
export function asides(s: Scenario, others: { program: ProgramId; income?: number }[], said: string[] = []): string[] {
  const heard = (note: string) => said.some((text) => text.includes(note))
  const buildings = s.homeType === 'condo' ? [...new Set(others.flatMap(({ program }) => APPROVED[program] ?? []))].filter((note) => !heard(note)) : []
  const rural = others.find(({ program, income = s.annualIncome }) => countsHousehold(program, { ...s, annualIncome: income }))
  // What a smaller household would get or have to earn says so already.
  if (!rural || heard('For a smaller household')) return buildings
  const smaller = rural.income === undefined ? "A smaller household can't get the USDA loan here." : `With an income of ${usd(rural.income)}, a smaller household can't get the USDA loan.`
  return heard(smaller) ? buildings : [...buildings, `${heard(HOUSEHOLD) ? '' : `${HOUSEHOLD} `}${smaller}`]
}

/** Nothing down is only for USDA and VA loans, so a down payment someone typed can be all that rules the others out. */
const LEFT_OPEN: { down: DownPayment } = { down: { kind: 'best' } }
const NOT_WITH_THIS = 'no loan works with this down payment. With the best one'

/** For the highest price. `named`: the loans they name beside this one. */
export function answerCautions(s: Scenario, { best, offers }: Answer, place: Place, rates: RatesByTerm): { cautions: string[]; named: Lent[] } {
  if (!best?.position) return { cautions: [], named: [] }
  /** They have notes of their own. */
  const named: Lent[] = []
  const others: Left['others'] = (start, some) => {
    const top = (all: Offer[]) => some(all).reduce((a, b) => (b.price > a.price ? b : a))
    const now = top(offers)
    const then = now.price || s.down.kind === 'best' ? now : top(evaluate({ ...s, ...LEFT_OPEN }, place, rates).offers)
    if (!then.price) return `${start} no loan works yet.`
    if (then.position!.loan) named.push({ program: then.program, position: then.position! })
    return `${start} ${then === now ? '' : `${NOT_WITH_THIS} `}the most is ${usd(then.price)}, ${paidHow(then)}.`
  }
  const cash = offers.find((o) => o.program === 'cash')!.price
  const out = cautions(best.program, best.position, s, { others, cash: cash >= Math.max(best.price * 0.9, SMALL_LOAN) ? `Paying cash works up to ${usd(cash)}.` : '' })
  return { cautions: [...out, ...asides(s, named, out)], named }
}

/** For one home. `unknown`: amounts nobody gave. They are then the least that will do for the loan above, which says nothing about the others. */
export function homeCautions(s: Scenario, { price, best, offers, needs }: HomeAnswer, place: Place, rates: RatesByTerm, unknown?: Unknown): string[] {
  if (!best) {
    // No loan takes what they put down. The answer then names the one that takes the least.
    const least = leastLoan(s, place, rates, price)
    return least ? asides(s, [least]) : []
  }
  if (!best.position) return []
  const named: HomeOffer[] = []
  const guessed = unknown?.income || unknown?.cash
  const others: Left['others'] = (start, some) => {
    if (guessed) return ''
    const cheapest = (all: HomeOffer[]) => some(all).filter((o) => o.affordable && o.position!.loan > 0).sort((a, b) => a.position!.monthly.total - b.position!.monthly.total)[0]
    const works = ({ program, position }: HomeOffer) => `${aLoan(program)} works, at ${usd(position!.monthly.total)} a month.`
    const now = cheapest(offers)
    const then = now || s.down.kind === 'best' ? now : cheapest(evaluateHome({ ...s, ...LEFT_OPEN }, place, rates, price).offers)
    // Where nothing works at all, the answer above says so already.
    if (!then) return best.affordable ? `${start} no loan works yet.` : ''
    named.push(then)
    return `${start} ${then === now ? '' : `${NOT_WITH_THIS} `}${works(then)}`
  }
  const outright = offers.find((o) => o.program === 'cash' && o.affordable)?.position
  const raise = () => {
    const income = guessed ? null : roundNeeds(needs).income
    if (income === null || income <= RULES.usda.incomeLimit1to4) return ''
    const theirs = roundNeeds(evaluateHome({ ...s, usdaArea: false }, place, rates, price).needs).income
    return theirs === income ? '' : theirs === null ? 'For a smaller household no income is enough on its own.' : `For a smaller household this home takes an income of ${usd(theirs)} a year.`
  }
  const out = cautions(best.program, best.position, s, {
    others, raise, cash: best.affordable && outright ? `Paying cash works too: ${usd(enough(outright.cash.toClose))} at closing, and ${usd(outright.monthly.total)} a month.` : '',
  })
  return [...out, ...asides(s, named, out)]
}
