/**
 * Paying off a loan as agreed, and with more than that. Pure functions.
 *
 * Conventions:
 * - The rate is a yearly one, charged monthly (rate / 12). Nothing is rounded: callers round for display.
 * - The first payment is a month from now. Extra money each month goes straight to what is owed.
 * - A one-time extra is paid today, before the first payment. The monthly payment stays what it was.
 */
import { paymentFactor } from './math'

/** What a calculation accepts. The page and every tool use the same limits. */
export const PAYOFF_LIMITS = {
  years: { min: 1, max: 40 },
  rate: { min: 0, max: 50 },
  money: { max: 1_000_000_000 },
  /** A payment that needs longer than this is turned down. */
  months: 1200,
} as const

export interface Loan {
  /** Owed today. */
  balance: number
  ratePct: number
  /** What is fixed: how long is left, or the payment. */
  terms: { years: number } | { payment: number }
}

export interface PayoffInput extends Loan {
  extraMonthly: number
  extraNow: number
}

export interface PayoffPoint {
  /** 0 is today. */
  month: number
  interest: number
  /** Goes to what is owed, extras included. */
  principal: number
  balance: number
}

/** The monthly payment without extras. */
export const paymentOf = ({ balance, ratePct, terms }: Loan): number =>
  ('payment' in terms ? terms.payment : balance * paymentFactor(ratePct / 100, terms.years * 12))

/** One point per month, today first, ending with the month the loan is gone. Ends unfinished after `PAYOFF_LIMITS.months`. */
export function payoffPath(loan: Loan, extraMonthly = 0, extraNow = 0): PayoffPoint[] {
  const rate = loan.ratePct / 100 / 12
  const payment = paymentOf(loan)
  const last = 'years' in loan.terms ? loan.terms.years * 12 : Infinity
  const atOnce = Math.min(extraNow, loan.balance)
  let balance = loan.balance - atOnce
  const points: PayoffPoint[] = [{ month: 0, interest: 0, principal: atOnce, balance }]
  for (let month = 1; balance > 0 && month <= PAYOFF_LIMITS.months; month++) {
    const interest = balance * rate
    // A payment for a number of years ends then, whatever rounding in the computer left over. Under half a cent is no debt either.
    const due = payment + extraMonthly - interest
    const principal = month === last || balance - due < 0.005 ? balance : due
    balance -= principal
    points.push({ month, interest, principal, balance })
  }
  return points
}

/** Why a payment never ends the loan, or takes too long. Judged without extras, so that there is something to compare with. */
export function endless(loan: Loan): { why: 'interest'; interest: number } | { why: 'long' } | null {
  if (!('payment' in loan.terms)) return null
  const interest = (loan.balance * loan.ratePct) / 1200
  if (loan.terms.payment - interest < 0.005) return { why: 'interest', interest }
  return payoffPath(loan).at(-1)!.balance > 0 ? { why: 'long' } : null
}

const summarize = (points: PayoffPoint[]) => {
  const interest = points.reduce((sum, p) => sum + p.interest, 0)
  return { months: points[points.length - 1].month, interest, paid: points[0].balance + points[0].principal + interest, points }
}

export type PayoffPlan = ReturnType<typeof summarize>
export type PayoffModel = ReturnType<typeof comparePayoff>

/** Everything the page shows, from checked numbers. */
export function comparePayoff(input: PayoffInput) {
  const { extraMonthly, extraNow } = input
  const agreed = summarize(payoffPath(input))
  const payment = paymentOf(input)
  const against = (monthly: number, now: number) => {
    const plan = summarize(payoffPath(input, monthly, now))
    return { plan, monthsSaved: agreed.months - plan.months, interestSaved: agreed.interest - plan.interest }
  }
  return {
    input, payment, agreed,
    ...against(extraMonthly, extraNow),
    hasExtra: extraMonthly > 0 || extraNow > 0,
    /** The same loan with more on top of what is paid now. */
    more: stepsFor(payment).map((add) => {
      const { plan, monthsSaved, interestSaved } = against(extraMonthly + add, extraNow)
      return { add, months: plan.months, monthsSaved, interestSaved }
    }),
  }
}

/** Round amounts worth about 10, 25, 50 and 100% of a payment. */
function stepsFor(payment: number): number[] {
  const round = (amount: number) => {
    const unit = 10 ** Math.floor(Math.log10(amount))
    return [5, 2.5, 2, 1].map((n) => n * unit).find((n) => n <= amount * 1.0001)!
  }
  return [...new Set([0.1, 0.25, 0.5, 1].map((share) => round(Math.max(1, payment * share))).map((n) => Math.max(1, Math.round(n))))]
}

export interface PayoffRow { period: number; interest: number; principal: number; balance: number }

/** Rows for the schedule table and the chart of payments. The first is today when something is paid today. */
export function payoffRows(points: PayoffPoint[], step: 'year' | 'month'): PayoffRow[] {
  const stride = step === 'year' ? 12 : 1
  const rows: PayoffRow[] = points[0].principal > 0 ? [{ ...points[0], period: 0 }] : []
  for (const { month, interest, principal, balance } of points.slice(1)) {
    const period = Math.ceil(month / stride)
    const row = rows[rows.length - 1]
    if (row?.period === period) Object.assign(row, { interest: row.interest + interest, principal: row.principal + principal, balance })
    else rows.push({ period, interest, principal, balance })
  }
  return rows
}

/** 27 -> "2 years 3 months" */
export function spell(months: number): string {
  const [years, rest] = [Math.floor(months / 12), months % 12]
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  return [years && count(years, 'year'), (rest || !years) && count(rest, 'month')].filter(Boolean).join(' ')
}

/** "April 2034": the month `months` after a day written as 2027-01-31. */
export function monthAfter(day: string, months: number): string {
  const [year, month] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + months, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** One plain sentence or two describing the outcome, for the finding and for screen readers. */
export function describePayoff(model: PayoffModel, format: (dollars: number) => string): string {
  const { agreed, plan, hasExtra, input, interestSaved, monthsSaved } = model
  if (!hasExtra) {
    return `As agreed, this loan ends in ${spell(agreed.months)}. You pay back the ${format(input.balance)} and ${format(agreed.interest)} of interest.`
  }
  const extra = [input.extraMonthly > 0 && `${format(input.extraMonthly)} more a month`, input.extraNow > 0 && `${format(input.extraNow)} today`].filter(Boolean).join(' and ')
  const saves = interestSaved < 0.5 ? '' : ` and saves ${format(interestSaved)} of interest`
  if (plan.months === 0) return `Paying ${format(input.balance)} today ends this loan${saves}.`
  if (monthsSaved === 0) return `Paying ${extra} ends this loan in ${spell(plan.months)}, the same month as before,${saves ? saves.replace(' and', ' but') : ' with a smaller last payment'}.`
  return `Paying ${extra} ends this loan in ${spell(plan.months)} instead of ${spell(agreed.months)}${saves}.`
}
