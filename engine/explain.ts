import type { MiTerms } from './amortization'
import { blocked, firstHome } from './blocked'
import { answerCautions, asides } from './cautions'
import { listed, share, usd } from './format'
import { enough } from './home'
import { deedTaxes, type Place, type Step } from './place'
import { aLoan } from './programs'
import type { RatesByTerm } from './rates'
import { RULES } from './rules'
import { evaluate, overridesOf, type Answer, type Decider, type HomeOffer, type Offer, type Scenario } from './scenario'
import type { Lent } from './ways'

/** The answer in words. The web page and the MCP tools both use these, so they never disagree. */

export const DECIDER_WORDS: Record<Decider, string> = {
  income: 'Income decides', cash: 'Cash decides', loanLimit: 'The loan limit decides', down: 'Your down payment decides', nothing: 'No loan works',
}

export interface Explanation {
  decidedBy: Decider
  title: string
  detail: string
  /** What could still stop this purchase, though it passes every rule here. */
  cautions: string[]
  /** The loans behind the other prices and amounts it gives. */
  named: Lent[]
  /** Price change for the next $1,000 of yearly income, and the next $1,000 of cash. Income can lower it: see `incomeEnds`. */
  perThousand: { income: number; cash: number }
}

/** For a sentence, "about $3,890" reads better than "$3,887". */
const about = (n: number) => usd(n >= 1_000 ? Math.round(n / 10) * 10 : n)

export function perThousand(s: Scenario, place: Place, rates: RatesByTerm, now: number) {
  const gain = (change: Partial<Scenario>) => {
    const by = (evaluate({ ...s, ...change }, place, rates).best?.solution.price ?? 0) - now
    return Math.abs(by) < 1 ? 0 : by
  }
  return { income: gain({ annualIncome: s.annualIncome + 1_000 }), cash: gain({ cash: s.cash + 1_000 }) }
}

export interface IncomeCeiling {
  /** The highest income that still has it. */
  line: number
  what: 'the USDA loan' | 'the lower tax for first-time buyers'
}

/** What this buyer has only up to some income: USDA loans, and in Washington, DC a lower tax for first-time buyers. */
export function incomeCeilings(s: Scenario, place: Place): IncomeCeiling[] {
  const { firstTime } = place.closing
  return [
    ...(s.usdaArea || s.program === 'usda' ? [{ line: RULES.usda.incomeLimit5to8, what: 'the USDA loan' } as const] : []),
    ...(firstTime && s.firstTimeBuyer ? [{ line: firstTime.income, what: 'the lower tax for first-time buyers' } as const] : []),
  ]
}

/** The first of those that earning this much more would put an end to. */
export const incomeEnds = (s: Scenario, place: Place, more: number): IncomeCeiling | null =>
  incomeCeilings(s, place).find(({ line }) => s.annualIncome <= line && s.annualIncome + more > line) ?? null

/** What the next $1,000 is worth. Only that much: a larger change can open another loan. */
function next({ income, cash }: Explanation['perThousand'], s: Scenario, place: Place): string {
  const saved = cash > 0 ? `the next $1,000 saved adds about ${about(cash)}` : 'the next $1,000 saved adds nothing'
  if (income > 0) return `The next $1,000 of yearly income adds about ${about(income)}; ${saved}.`
  const ends = income < 0 && incomeEnds(s, place, 1_000)
  // Only for this raise: a larger one can make up for what is lost.
  if (ends) {
    return `T${saved.slice(1)}; the next $1,000 of yearly income lowers this price by about ${about(-income)}, because ${ends.what} ${
      ends.what === 'the USDA loan' ? `closes at ${usd(ends.line)} a year` : `ends at ${usd(ends.line)} a year for one person`}.`
  }
  return cash > 0 ? `T${saved.slice(1)}; the next $1,000 of income adds nothing.` : 'Neither the next $1,000 of income nor the next $1,000 saved adds anything.'
}

/** Why the dollars someone typed as a down payment hold the price down, with cash and income to spare. */
function typedDown(typed: number, { solution, program }: Offer): string {
  const share = `${Number(((1 - solution.ltv) * 100).toFixed(1))}%`
  return solution.atTierEdge
    ? `At a higher price, ${usd(typed)} would be less than ${share} down, and that loan costs more than you could carry.`
    : `${usd(typed)} is ${share} of this price, the least ${aLoan(program)} takes.`
}

/** What a larger down payment would do for someone who typed one, with the cash they have. Tried, not assumed. */
function moreDown(s: Scenario, place: Place, rates: RatesByTerm, now: number): string {
  if (s.down.kind === 'best') return ''
  const down = { kind: s.down.kind, value: s.down.value + (s.down.kind === 'percent' ? 1 : 1_000) }
  const then = evaluate({ ...s, down }, place, rates).best?.solution.price ?? 0
  return then > now ? 'Putting more down raises the price.' : 'Putting more down would take more cash than you have.'
}

/** Why the price stops where it does: from there on, a tax on all of it is higher. */
function beforeTax(s: Scenario, place: Place, price: number): { title: string; detail: string } {
  const deeds = deedTaxes(place, overridesOf(s))
  const steps = deeds.steps ?? []
  const i = steps.findIndex((t) => Math.abs(t.from - price) < 1)
  const none: Step = { from: 0, rate: 0 }
  const [{ from, rate, flat = 0 }, { rate: rateBefore, flat: flatBefore = 0 }] = [steps[i], steps[i - 1] ?? none]
  /** Homes below the line are taxed too. */
  const taxedBefore = rateBefore > 0 || deeds.transfer.some((t) => t.rate > 0 && t.exempt < from)
  // Some taxes start at a price, and some only above it.
  const above = from % 1_000 === 1
  const line = usd(above ? from - 1 : from)
  const what = deeds !== place.closing ? 'lose the lower tax for first-time buyers here' : flat > flatBefore ? 'are taxed on the whole price here, with no part of it exempt'
    : `bring a ${taxedBefore ? 'higher ' : ''}tax on the whole price here`
  return {
    title: above ? `Holding at ${line}` : `Holding just under ${line}`,
    detail: `Homes ${above ? `over ${line}` : `at ${line} or more`} ${what}, which adds ${usd(from * (rate - rateBefore) + flat - flatBefore)} to the cash you need.`,
  }
}

export function explain(s: Scenario, place: Place, rates: RatesByTerm, answer: Answer): Explanation {
  const { best, decidedBy } = answer
  if (!best) {
    const why = blocked(s, place, rates, answer)
    return { decidedBy, ...why, cautions: asides(s, why.named), perThousand: { income: 0, cash: 0 } }
  }

  const per = perThousand(s, place, rates, best.solution.price)
  const { solution } = best
  const outright = best.position!.loan === 0
  const { cautions, named } = answerCautions(s, answer, place, rates)
  // A price this low is a start, not an answer. Say what a real home would take.
  const start = best.program === 'cash' ? null : firstHome(s, place, rates, answer.offers, best.price)
  if (start && !cautions.some((c) => c.endsWith(start.text))) {
    cautions.push(start.text, ...asides(s, start.named, cautions))
    named.push(...start.named)
  }
  const say = (title: string, detail: string): Explanation => ({ decidedBy, title, detail, cautions, named, perThousand: per })

  if (solution.binding.includes('step')) {
    const { title, detail } = beforeTax(s, place, solution.price)
    return say(title, detail)
  }
  if (solution.binding.includes('loanStep')) {
    const { from, rate } = place.closing.loanStep!
    const fee = best.position!.financedFee
    return say(`Holding just under a ${usd(from)} loan`, `${fee > 0 ? `That counts the fee of ${usd(fee)} added to the balance. ` : ''}The tax on the mortgage is higher here for loans of ${usd(from)} or more, which adds ${usd(from * rate)} to the cash you need.`)
  }
  if (best.program === 'cash') {
    return say('Cash decides this price', `With no loan there is no lender limit. The price${s.reserveMonths ? ', closing costs and reserves' : ' and closing costs'} use every dollar you have.`)
  }
  if (decidedBy === 'loanLimit') {
    const size = usd(solution.loan)
    const largest = best.program === 'fha' ? place.limits.fha : place.limits.conforming
    return say('The loan limit decides this price',
      `${solution.loan > largest - 1 ? `${best.name} loans here stop at ${size}.` : `${best.name} loans over ${size} cost more here, too much for these numbers.`} ${
        s.down.kind === 'best' ? 'Past that size, this loan takes a dollar of cash for every extra dollar of price.' : moreDown(s, place, rates, solution.price)}`)
  }
  if (decidedBy === 'down' && outright) {
    return say('Your down payment decides this price', 'It pays for all of this home. A pricier one needs a loan, and closing one takes more cash than you have.')
  }
  if (decidedBy === 'down') return say('Your down payment decides this price', `${typedDown((s.down as { value: number }).value, best)} ${moreDown(s, place, rates, solution.price)}`)
  if (decidedBy === 'income') {
    return say('Income decides this price', outright
      ? 'You could pay cash. Taxes and insurance on a pricier home would pass your monthly limit.'
      : `The monthly payment is at your limit. ${next(per, s, place)}`)
  }
  // Stopping at a cheaper step is the calculator's choice. A down payment the buyer typed only ends up there because they said so.
  if (solution.atTierEdge && s.down.kind === 'best' && !outright) {
    const down = Math.round((1 - solution.ltv) * 100)
    return say(`Holding at ${down}% down`,
      `${down === 20
        ? 'A higher price would mean less than 20% down and mortgage insurance on the whole loan, which costs more than it buys.'
        : `A higher price would mean less than ${down}% down and a costlier loan.`} ${next(per, s, place)}`)
  }
  const rest = s.reserveMonths ? ', closing costs and reserves' : ' and closing costs'
  return say('Cash decides this price', outright
    ? `You could pay for it without a loan: the price${rest} use every dollar. A small loan would cost more to close than it adds. ${next(per, s, place)}`
    : `The payment has room to spare, but the down payment${rest} use every dollar. ${next(per, s, place)}`)
}

/** Every lending rule this purchase breaks, in words. */
export function brokenRules({ program, checks, position }: Pick<HomeOffer, 'program' | 'checks' | 'position'>, s: Scenario): string[] {
  const loan = position?.loan ?? 0
  const costs = [loan ? 'the down payment' : 'the price', 'closing costs', ...(s.pointsPercent && loan ? ['points'] : []), ...(s.reserveMonths ? ['reserves'] : [])]
  // Taxes and insurance alone can be more than the buyer's own limit, however much they put down.
  const anyway = loan || program === 'cash' ? '' : ', even before any loan payment'
  return checks.filter((c) => !c.ok).map(({ rule, over, limit, largerFrom }) => {
    const by = usd(Math.ceil(over))
    switch (rule) {
      case 'frontRatio': return `Housing costs are ${by} a month over ${share(limit)} of income${anyway}.`
      case 'backRatio': return `Housing plus debts are ${by} a month over ${share(limit)} of income${anyway}.`
      // The same whole dollars that someone is told to have.
      case 'cash': return `Cash is ${usd(enough(over))} short of ${listed(costs)}.`
      case 'loanLimit': return `The loan is ${by} over the ${usd(limit)} limit${largerFrom ? ` for less than ${share(largerFrom)} down` : ''}.`
      case 'loanFloor': return `The loan is ${by} under the ${usd(limit)} where jumbo loans start.`
      case 'minDown': return `The down payment is ${by} under the minimum.`
    }
  })
}

/**
 * FHA often wins by a hair on price alone. When a conventional loan gets nearly as far, most buyers
 * are better off with it, because its insurance ends once they reach 20% equity. For someone who asked for one kind
 * of loan, the other can reach further, and then neither is close behind.
 */
export function closeCall(answer: Answer, termYears: number): string | null {
  const { best, offers } = answer
  // The other way round it hangs on the insurance, which is our own estimate.
  if (best?.program === 'conventional' && best.position?.mi) {
    const fha = offers.find((o) => o.program === 'fha')
    // At the very same price, a jump in the tax holds both of them there.
    if (!fha?.position || fha.price >= best.price || fha.price < best.price * 0.98) return null
    // Where cash decides, dearer insurance only takes more in reserves. Twice as dear, that has to be more than FHA is behind.
    const { monthly, cash } = best.position
    const reserves = (cash.reserves / monthly.total) * monthly.mortgageInsurance
    if (answer.decidedBy !== 'income' && !(answer.decidedBy === 'cash' && reserves / cash.total > 1 - fha.price / best.price)) return null
    return `An FHA loan reaches ${usd(fha.price)}, nearly as much, and could reach further if mortgage insurance on the conventional loan costs you clearly more than our estimate of ${usd(best.position.monthly.mortgageInsurance)} a month.`
  }
  const other = offers.find((o) => o.program === 'conventional')
  // Someone who asks about FHA but has saved enough to need no loan pays for no insurance either.
  const mi = best?.position?.mi
  if (best?.program !== 'fha' || !mi || !other?.position || other.price > best.price || other.price < best.price * 0.97) return null
  const ends = other.position.mi ? 'conventional insurance ends when you own about 20% of the home' : 'that loan needs none'
  return `A conventional loan reaches ${usd(other.price)}, nearly as much. FHA insurance lasts ${insuranceLasts(mi, termYears)}; ${ends}.`
}

/** "11 years", or "as long as the loan": FHA insurance ends after 11 years at the earliest, and some loans are paid off before that. */
export const insuranceLasts = ({ end }: MiTerms, termYears: number) => (end.kind === 'months' && end.months < termYears * 12 ? `${end.months / 12} years` : 'as long as the loan')
