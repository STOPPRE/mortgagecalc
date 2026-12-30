import { share, usd } from './format'
import { costPieces, type Place } from './place'
import { aLoan, buildPrograms, leastDown, leastShareDown, PROGRAM_NAMES, type Program } from './programs'
import type { RatesByTerm } from './rates'
import { RULES } from './rules'
import { borrowerOf, evaluate, evaluateHome, inPlay, maxPrice, overridesOf, paysCash, type Answer, type DownPayment, type HomeAnswer, type Offer, type Scenario } from './scenario'
import { RANGES } from './validate'
import { loansBehind, waysToReach, type Lent, type Way } from './ways'

const BEST: DownPayment = { kind: 'best' }

/** A small home, to show what it takes to get started. */
export const FIRST_HOME = 100_000

/** "FHA loans take at least 3.5% down, conventional loans 5%." */
function smallestDown(programs: Program[]): string {
  const text = programs
    .map((p) => ({ name: PROGRAM_NAMES[p.id], down: leastShareDown(p) }))
    .sort((a, b) => a.down - b.down)
    .map(({ name, down }, i) => `${name === 'Conventional' || name === 'Jumbo' ? name.toLowerCase() : name} loans ${i ? share(down) : `take at least ${share(down)} down`}`)
    .join(', ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}

const NO_SCORE = [
  'No loan is open at this credit score', `FHA loans start at a score of ${RULES.fha.minScore}, conventional loans at ${RULES.conventional.minScore}.`,
] as const

/** How someone pays for it. The highest price of a loan can be one that this buyer reaches without any. */
export const paidHow = ({ program, position }: Offer) => (position!.loan ? `with ${aLoan(program)}` : 'paid in cash')

const openLoans = (s: Scenario, rates: RatesByTerm) => buildPrograms(borrowerOf(s), rates).filter((p) => inPlay(s, p.id) && !p.unavailable)

/** A sentence, and the loans that its amounts count on. */
interface Start { text: string; named: Lent[] }

/** What a small home would take, for someone who can't reach one yet, or how far their savings go without a loan. null = nothing useful to say. */
export function firstHome(s: Scenario, place: Place, rates: RatesByTerm, offers: Offer[], reach = 0): Start | null {
  if (reach >= FIRST_HOME) return null
  const outright = offers.find((o) => o.program === 'cash')!.price
  if (outright >= FIRST_HOME) return { text: `Paying cash works up to ${usd(outright)}.`, named: [] }
  // Dollars down that would pay for the small home outright say nothing about a loan.
  if (s.down.kind === 'dollars' && s.down.value > FIRST_HOME) return null
  const say: Partial<Record<Way['id'], (w: Way) => string>> = {
    income: ({ to }) => `${usd(to)} a year`,
    cash: ({ to, change }) => `${usd(to)} saved${change?.program === 'cash' ? ' to pay for it in cash' : ''}`,
    debts: ({ to }) => `debts of ${usd(to)} a month or less`,
  }
  const ways = waysToReach(s, evaluateHome(s, place, rates, FIRST_HOME)).ways.filter(({ id }) => say[id])
  if (!ways.length) return null
  return { text: `A ${usd(FIRST_HOME)} home here would take ${ways.map((w) => say[w.id]!(w)).join(', or ')}.`, named: loansBehind(s, { ways }, place, rates, FIRST_HOME) }
}

/** The loan that takes the least down on a home at this price. undefined = none is open at this score. */
export const leastLoan = (s: Scenario, place: Place, rates: RatesByTerm, price: number) => openLoans(s, rates)
  .flatMap((p) => { const down = leastDown(p, place.limits, price); return down === null ? [] : [{ program: p.id, down }] })
  .sort((a, b) => a.down - b.down)
  .at(0)

/** Why no loan can be used for one home, whatever the buyer earns or has. null = one can. */
export function closedTo(s: Scenario, place: Place, rates: RatesByTerm, price: number, { best, offers }: HomeAnswer): string | null {
  if (best) return null
  if (s.program !== 'best') return offers.find((o) => o.program === s.program)!.unavailable
  const least = leastLoan(s, place, rates, price)
  if (!least) return `${NO_SCORE.join('. ')}`
  const typed = s.down.kind === 'percent' ? `${s.down.value}%` : s.down.kind === 'dollars' ? usd(s.down.value) : 'so little'
  return `No loan takes ${typed} down on this home. The least is ${usd(Math.ceil(least.down - 1e-6))} (${share(least.down / price)}), with ${aLoan(least.program)}.`
}

/**
 * Why no loan works, named after the rule that stops every one of them, and what would change that.
 * Each reason is checked with the solver, not guessed, so it holds for any mix of numbers. `named`: the loans behind the
 * other answers and amounts it gives.
 */
export function blocked(s: Scenario, place: Place, rates: RatesByTerm, { offers }: Answer): { title: string; detail: string; named: Lent[] } {
  const works = (change: Partial<Scenario>) => {
    const next = { ...s, ...change }
    return maxPrice(next, place, buildPrograms(borrowerOf(next), rates), costPieces(place, overridesOf(next))).solution.price >= 1
  }
  const allCash = paysCash(s)
  const asked = s.program === 'best' || allCash ? null : offers.find((o) => o.program === s.program)!
  const any = asked ? evaluate({ ...s, program: 'best' }, place, rates).best : null
  /** With the down payment left open. */
  const free = s.down.kind === 'best' || allCash ? null : evaluate({ ...s, down: BEST }, place, rates).best
  const answers = (start: string, offer: Offer) => `${start}, the answer is ${usd(offer.price)}, ${paidHow(offer)}.`
  const say = (title: string, ...parts: (string | Start | null)[]) => {
    const start = parts.find((part) => part !== null && typeof part === 'object') as Start | undefined
    return {
      title, named: [...(start?.named ?? []), ...[any, free].flatMap((o) => (o?.position!.loan ? [{ program: o.program, position: o.position! }] : []))],
      detail: [
        ...parts.map((part) => (part === start ? start?.text : part)), any && answers('With any loan type allowed', any), free && answers('With the best down payment', free),
      ].filter(Boolean).join(' '),
    }
  }

  // The loan itself is closed to this buyer.
  if (asked?.unavailable) return say(`${asked.name} loans aren’t an option here`, asked.unavailable)
  const open = openLoans(s, rates)
  if (!open.length) return say(...NO_SCORE)
  /** With as much income as anyone could want. For a USDA loan that is its own limit: a higher income closes it. */
  const withIncome = (change: Partial<Scenario> = {}, most: number = RANGES.annualIncome.max) => (
    [most, ...(open.some((p) => p.id === 'usda') ? [RULES.usda.incomeLimit5to8] : [])].some((annualIncome) => works({ ...change, annualIncome }))
  )
  const allTheCash = { cash: RANGES.cash.max }
  /** The ones that take the down payment they set, given plenty of everything else. That is more than anyone can type: with 99.95% down, the smallest jumbo loan is for a home of $1.7 billion. */
  const able = open.filter((p) => withIncome({ cash: 9e12, monthlyDebts: 0, program: p.id }, 9e12))
  // USDA takes any down payment, but no high income. Where it can't be had at all, what such a home costs a month is in the way.
  const usable = able.length ? able : open.filter((p) => leastShareDown(p) === 0)
  if (!usable.length) return say('That down payment is too small', smallestDown(open))
  if (asked?.program === 'jumbo') {
    return say('A jumbo loan is out of reach', `Jumbo loans here start at ${usd(place.limits.conforming)}, more than these numbers support.`)
  }

  // The buyer's own numbers are in the way.
  const start = free ? null : firstHome(s, place, rates, offers)
  // What the most generous loan lets housing take. USDA has a limit for housing alone, besides the one that counts the debts.
  const part = (limit: number | null) => (limit === null ? Infinity : (s.annualIncome / 12) * limit)
  const { cap, room, alone } = usable.flatMap((p) => p.sheets.map(({ frontEnd, backEnd }) => {
    const [housing, withDebts] = [part(frontEnd), part(backEnd) - s.monthlyDebts]
    return housing < withDebts ? { cap: frontEnd, room: housing - s.hoaPerMonth, alone: PROGRAM_NAMES[p.id] } : { cap: backEnd, room: withDebts - s.hoaPerMonth, alone: null }
  })).reduce((a, b) => (b.room > a.room ? b : a))
  // Less than half a dollar would be "the $0 a month left".
  if (room < 0.5) {
    // With an income of a few dollars a year, it isn't what they owe that uses up "$0 a month".
    if (part(cap) < 0.5) {
      const canPayCash = offers.some((o) => o.program === 'cash' && o.price > 0)
      return say('No income to support a loan', `Lenders size a loan by income, ${canPayCash ? 'so only an all-cash purchase is possible' : 'and closing takes savings too'}.`, start)
    }
    const taken = s.hoaPerMonth + (alone ? 0 : s.monthlyDebts)
    // With a few cents left, the limit could round up to a dollar more than what uses it up.
    const limit = usd(Math.min(part(cap), taken))
    if (alone) return say('HOA dues already use up the limit', `${alone} loans allow ${share(cap!)} of income for housing, which is ${limit} a month, and HOA dues alone take ${usd(taken)}.`, start)
    const [title, what] = !s.hoaPerMonth ? ['Debts', 'debts'] : s.monthlyDebts ? ['Debts and dues', 'debts and HOA dues'] : ['HOA dues', 'HOA dues']
    return say(`${title} already use up the limit`, `${share(cap!)} of income is ${limit} a month, and ${what} take ${usd(taken)}. Nothing is left for housing.`, start)
  }

  const costs = [
    ...(allCash || (s.down.kind !== 'best' && !s.down.value) ? [] : [s.down.kind === 'best' ? 'the smallest down payment' : 'the down payment you set']),
    'closing costs', ...(s.reserveMonths ? ['reserves'] : []),
  ]
  const list = costs.length > 1 ? `${costs.slice(0, -1).join(', ')} and ${costs[costs.length - 1]}` : costs[0]
  const shortOfCash = `${list[0].toUpperCase()}${list.slice(1)} come to more than the ${usd(s.cash)} you have.`
  const after = [...(s.monthlyDebts && !alone ? ['debts'] : []), ...(s.hoaPerMonth ? ['HOA dues'] : [])].join(' and ')
  const left = `the ${usd(room)} a month ${alone ? `${alone} loans allow for housing${after && ` after ${after}`}` : after ? `left after ${after}` : `that ${share(cap ?? 1)} of income allows`}`
  // Someone who sets a down payment in dollars only gets homes that cost at least as much, whatever they have saved.
  const tooMuchDown = s.down.kind === 'dollars' && s.down.value > 0 && works({ ...allTheCash, down: BEST }) ? `A home that takes ${usd(s.down.value)} down costs more than that, and its taxes and insurance take more than ${left}.` : null
  const shortOfIncome = tooMuchDown ?? `Taxes and insurance on even a small home take more than ${left}.`
  if (works(allTheCash)) return say('Not enough cash yet', shortOfCash, start)
  if (withIncome() || !able.length) return say(tooMuchDown ? 'That down payment is too large' : 'Not enough income yet', shortOfIncome, start)
  return say('Not enough income or cash yet', shortOfIncome, shortOfCash)
}
