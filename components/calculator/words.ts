import {
  buildSchedule, capital, inWords, NO_GROWTH, PROGRAM_NAMES, roundNeeds, scheduleOf, share, span, typicalValue, usd,
  type Answer, type Area, type HomeAnswer, type Position, type Scenario, type Schedule, type ScheduleInput, type Unknown,
} from '@/engine'
import type { Market } from '@/server/market'

/** Wordings the sections of the page share, kept apart from the drawing so they can be tested. */

/** "Dec 21" */
export const weekName = (market: Pick<Market, 'weekOf'>) =>
  new Date(`${market.weekOf}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** "2026-12-27" -> "December 27, 2026" */
export const dayName = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

/** "2021-01" -> "January 2021" */
export const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** "an FHA loan", "a VA loan", "a conventional loan" */
export const aLoan = (name: string) => {
  const spoken = name === 'Conventional' || name === 'Jumbo' ? name.toLowerCase() : name
  return `${name === 'FHA' ? 'an' : 'a'} ${spoken} loan`
}

/** Until someone names a home, the middle one in this place is the example. */
export function examplePrice(area: Area): number {
  const typical = typicalValue(area)
  return typical === null ? 400_000 : Math.round(typical / 1000) * 1000
}

/** What the example price is, for someone who hasn't named a home yet. Many places borrow the figure of their county. */
export function exampleWords(area: Area): string {
  if (area.medianValue === null) return 'That is only an example.'
  const where = area.valueFrom ? `in ${inWords(area.valueFrom)}` : 'there'
  return area.valueOver ? `The middle home ${where} costs more than that.` : `That is about the middle price ${where}.`
}

/** Someone who has enough for all of a home needs no income to buy it, only to keep it within their limit. */
const needsNoLoan = ({ best }: HomeAnswer, unknown?: Unknown) => unknown?.income === true && !unknown.cash && best?.position?.loan === 0

/** How far this buyer could go before a home that fits no longer would, with any loan. Without what is hardly any room. */
export function room(s: Scenario, answer: HomeAnswer, unknown?: Unknown): { income?: number; ratePoints?: number } {
  if (needsNoLoan(answer, unknown)) return {}
  const { income, ratePoints } = roundNeeds(answer.needs)
  return {
    ...(income && s.annualIncome - income >= 1_000 ? { income } : {}),
    ...(ratePoints !== null && ratePoints >= 0.1 ? { ratePoints: Math.floor(ratePoints * 10 + 1e-9) / 10 } : {}),
  }
}

/** The same in words. */
export function roomWords(s: Scenario, answer: HomeAnswer, unknown?: Unknown): string {
  if (needsNoLoan(answer, unknown)) {
    return s.annualIncome > 0 ? `Owning it${s.monthlyDebts > 0 ? ' and the debts' : ''} would take ${share(answer.best!.position!.backRatio)} of an income of ${usd(s.annualIncome)}.` : ''
  }
  const { income, ratePoints } = room(s, answer)
  const then = [income && `income fell to ${usd(income)}`, ratePoints && `rates rose ${ratePoints.toFixed(1)} points`].filter(Boolean)
  return then.length ? `It would still fit if ${then.join(', or if ')}.` : ''
}

/** What doesn't work for someone who can pay cash. Their own choice of loan or down payment may be all that is in the way. */
export const noLoanWords = ({ program }: Scenario, { otherDown }: HomeAnswer) =>
  `${program === 'best' ? 'No loan works' : `${capital(aLoan(PROGRAM_NAMES[program]))} doesn’t work`} with ${otherDown === null ? 'these numbers' : 'this down payment'}.`

/** What a home takes, for someone who didn't say what they earn or have. */
export function needWords(s: Scenario, unknown: Unknown, answer: HomeAnswer): string {
  if (needsNoLoan(answer, unknown)) return 'You could pay cash, whatever you earn.'
  const needs = [unknown.income && s.annualIncome > 0 && `earn ${usd(s.annualIncome)} a year`, unknown.cash && `have ${usd(s.cash)} saved`].filter(Boolean)
  return needs.length ? `You would need to ${needs.join(' and ')}.` : 'Any income would do.'
}

/** What the rate chart shows: the lowest and the highest price since 1986, or why rates don't matter to this buyer. */
export function historyTitle({ best, decidedBy }: Answer, low: number, high: number): string {
  const { price, position } = best!
  if (high - low >= price * 0.01) return `Rates alone have moved this price from ${usd(low)} to ${usd(high)}`
  const why = position!.loan <= 0 ? 'there is no loan in it'
    : { cash: 'cash sets it', loanLimit: 'the loan limit sets it', down: 'your down payment sets it', income: 'there is almost no loan in it', nothing: '' }[decidedBy]
  return `Rates have ${high - low < 1 ? 'never' : 'hardly ever'} moved this price: ${why}`
}

/** The finding, the facts, and what the extra payment buys. `plain` is the same loan without extra payments. */
export function billWords(input: ScheduleInput, now: Schedule, plain: Schedule): { title: string; lines: string[]; saved: string | null } {
  const first = now.years[0]
  if (input.loan <= 0) {
    return { title: `With no loan, this home costs ${usd(first.total / 12)} a month to keep`, lines: ['Property tax and insurance never stop.'], saved: null }
  }
  const lines = [`You would borrow ${usd(input.loan + input.financedFee)} and pay ${usd(now.totals.interest)} in interest.`]
  const turn = now.years.findIndex((y) => y.principal + y.extra > y.interest) + 1
  if (turn > 1) lines.push(`From year ${turn}, more of each payment goes to the loan than to interest.`)

  let title = `Of every payment in year 1, ${usd(first.interest / 12)} is interest`
  if (now.miLastMonth > 0 && input.mi) {
    if (now.miLastMonth >= now.payoffMonth) {
      title = 'Mortgage insurance lasts as long as this loan does'
      lines.push(`The mortgage insurance adds up to ${usd(now.totals.mortgageInsurance)}, unless you refinance out of it.`)
    } else {
      // Not "drops by": insurers can cut the price before it ends, so the last step is smaller than the whole.
      title = `The ${usd(first.mortgageInsurance / 12)} a month for mortgage insurance ends in year ${Math.ceil(now.miLastMonth / 12)}`
      const ask = now.month80 === null ? null : Math.ceil(now.month80 / 12)
      if (input.mi.end.kind === 'ltv' && ask !== null && ask > 0 && now.month80! < now.miLastMonth) lines.push(`You can ask to end the insurance in year ${ask}.`)
    }
  }
  const sooner = plain.payoffMonth - now.payoffMonth
  const less = plain.totals.interest - now.totals.interest
  const saved = input.extraMonthly && less >= 1
    ? `Paying ${usd(input.extraMonthly)} more a month ends the loan ${sooner > 0 ? `${span(sooner)} sooner` : 'on time'} and saves ${usd(less)} in interest.`
    : null
  return { title, lines, saved }
}

/** Every year of one purchase, and what stands out in it. `rise`: percent a year that taxes, insurance and dues go up. */
export function billOf(p: Position, termYears: number, extra: number, rise: number) {
  const input = scheduleOf(p, termYears, { ...NO_GROWTH, tax: rise / 100, insurance: rise / 100, hoa: rise / 100 }, extra)
  const now = buildSchedule(input)
  return { now, words: billWords(input, now, extra > 0 ? buildSchedule({ ...input, extraMonthly: 0 }) : now) }
}
