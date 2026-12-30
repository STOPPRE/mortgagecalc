import { loanMonths, type ScheduleInput } from './amortization'
import type { Position } from './solver'

/** The years after closing: what a purchase costs to own, and when one way of buying overtakes another. */

/** Nothing gets dearer and nothing appreciates. The default, because this app doesn't forecast. */
export const NO_GROWTH: ScheduleInput['growth'] = { home: 0, tax: 0, insurance: 0, hoa: 0 }

export function scheduleOf(p: Position, termYears: number, growth = NO_GROWTH, extraMonthly = 0): ScheduleInput {
  return {
    price: p.price, loan: p.loan, financedFee: p.financedFee, annualRate: p.annualRate, termMonths: termYears * 12, mi: p.mi,
    propertyTax: p.monthly.propertyTax * 12, homeInsurance: p.monthly.homeInsurance * 12, hoaMonthly: p.monthly.hoa,
    growth, extraMonthly,
  }
}

export interface Holding {
  /** Cash at closing plus every payment since. */
  paid: number
  interest: number
  mortgageInsurance: number
  balance: number
  homeValue: number
  equity: number
  /** What it really cost: everything paid, plus what that money could have earned elsewhere, less the equity left. */
  netCost: number
}

/** Owning for `months`, month by month. Entry 0 is closing day. */
export function holdings(input: ScheduleInput, cashAtClosing: number, months: number, savingsReturn = 0): Holding[] {
  const owed = input.loan + input.financedFee
  let now: Holding = {
    paid: cashAtClosing, interest: 0, mortgageInsurance: 0, balance: owed, homeValue: input.price,
    equity: input.price - owed, netCost: cashAtClosing - (input.price - owed),
  }
  let spent = cashAtClosing
  const all = [now]
  for (const m of loanMonths(input, months)) {
    const payment = m.interest + m.principal + m.extra + m.mortgageInsurance + m.propertyTax + m.homeInsurance + m.hoa
    spent = spent * (1 + savingsReturn / 12) + payment
    const equity = m.homeValue - m.balance
    now = {
      paid: now.paid + payment, interest: now.interest + m.interest, mortgageInsurance: now.mortgageInsurance + m.mortgageInsurance,
      balance: m.balance, homeValue: m.homeValue, equity, netCost: spent - equity,
    }
    all.push(now)
  }
  return all
}

/** Months during which one way of buying has cost less in all than another. */
export interface Lead {
  /** 0 = from closing day. */
  from: number
  /** null = still cheaper at the end. */
  to: number | null
}

/** Every stretch in which `a` is ahead of `b`. The one that takes less cash is always ahead on closing day, and can lose it later. */
export function leads(a: Holding[], b: Holding[]): Lead[] {
  const out: Lead[] = []
  let from: number | null = null
  const months = Math.min(a.length, b.length)
  for (let m = 0; m < months; m++) {
    // Under a dollar is a tie, not a win.
    const ahead = a[m].netCost < b[m].netCost - 1
    if (ahead && from === null) from = m
    if (!ahead && from !== null) {
      out.push({ from, to: m - 1 })
      from = null
    }
  }
  return from === null ? out : [...out, { from, to: null }]
}
