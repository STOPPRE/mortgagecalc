import { balanceFactor, paymentFactor } from './math'

/** When mortgage insurance stops. */
export type MiEnd =
  /**
   * Private MI: ends by law when the scheduled balance reaches this share of the original price (78%), and at the latest
   * halfway through the loan. `latest` is that month, for a loan that is already part way; otherwise it is half the term.
   */
  | { kind: 'ltv'; share: number; latest?: number }
  /** FHA with 10%+ down: ends after a fixed number of months. */
  | { kind: 'months'; months: number }
  | { kind: 'never' }

export interface MiTerms {
  /** Contract rate per year. */
  annualRate: number
  /** Private MI is charged on the original loan; FHA and USDA on each year's average balance. */
  basis: 'original' | 'averageBalance'
  end: MiEnd
}

export interface ScheduleInput {
  price: number
  /** Base loan, before any financed fee. */
  loan: number
  financedFee: number
  annualRate: number
  termMonths: number
  mi: MiTerms | null
  /** First-year amounts, in dollars. */
  propertyTax: number
  homeInsurance: number
  hoaMonthly: number
  /** Yearly growth, as fractions. */
  growth: { home: number; tax: number; insurance: number; hoa: number }
  extraMonthly?: number
}

export interface YearRow {
  year: number
  principal: number
  extra: number
  interest: number
  mortgageInsurance: number
  propertyTax: number
  homeInsurance: number
  hoa: number
  total: number
  endBalance: number
  homeValue: number
  equity: number
}

export interface Schedule {
  years: YearRow[]
  /** Months until the loan is gone (shorter than the term with extra payments). */
  payoffMonth: number
  /** Last month mortgage insurance is charged; 0 if there is none. */
  miLastMonth: number
  /** First month the balance is at or under 80% of the price, when you can ask to drop private MI. */
  month80: number | null
  totals: { interest: number; principal: number; mortgageInsurance: number; propertyTax: number; homeInsurance: number; hoa: number; paid: number }
}

export interface LoanMonth {
  /** 1 = the first payment. */
  month: number
  interest: number
  principal: number
  extra: number
  mortgageInsurance: number
  propertyTax: number
  homeInsurance: number
  hoa: number
  /** Still owed after this month's payment. */
  balance: number
  homeValue: number
}

/** Is mortgage insurance still owed in month `m` (1 = first payment)? Judged on the original schedule. */
function miOwed(end: MiEnd, m: number, scheduled: number, price: number, termMonths: number): boolean {
  if (end.kind === 'never') return true
  if (end.kind === 'months') return m <= end.months
  // Homeowners Protection Act: 78% of the original value, or the midpoint of the loan if that comes first.
  return scheduled > end.share * price + 1e-9 && m <= (end.latest ?? termMonths / 2)
}

/**
 * The loan one month at a time. Everything about a loan over time is added up from this. It can run
 * past the last payment, because taxes and insurance never stop.
 */
export function* loanMonths(input: ScheduleInput, months = input.termMonths): Generator<LoanMonth> {
  const { price, loan, annualRate, termMonths, growth, mi } = input
  const opening = loan + input.financedFee
  const r = annualRate / 12
  const payment = opening * paymentFactor(annualRate, termMonths)
  const extra = input.extraMonthly ?? 0
  let balance = opening
  let miActive = mi !== null && mi.annualRate > 0 && loan > 0
  let miMonthly = 0

  for (let month = 1; month <= months; month++) {
    const years = Math.floor((month - 1) / 12)
    if (mi && miActive && month % 12 === 1) {
      let base = loan
      if (mi.basis === 'averageBalance') {
        // Agencies bill the year's premium on the scheduled average balance, set at the start of the year.
        base = 0
        for (let m = 0; m < 12; m++) base += (loan * balanceFactor(annualRate, termMonths, years * 12 + m)) / 12
      }
      miMonthly = (base * mi.annualRate) / 12
    }
    if (mi && miActive) {
      const scheduled = loan * balanceFactor(annualRate, termMonths, month - 1)
      if (balance <= 0 || !miOwed(mi.end, month, scheduled, price, termMonths)) miActive = false
    }

    const interest = balance * r
    const principal = balance > 0 ? Math.min(payment - interest, balance) : 0
    const more = Math.min(extra, balance - principal)
    balance -= principal + more
    // The last scheduled payment leaves float dust, not debt.
    if (balance < 0.005) balance = 0
    yield {
      month, interest, principal, extra: more, balance,
      mortgageInsurance: miActive ? miMonthly : 0,
      propertyTax: (input.propertyTax * (1 + growth.tax) ** years) / 12,
      homeInsurance: (input.homeInsurance * (1 + growth.insurance) ** years) / 12,
      hoa: input.hoaMonthly * (1 + growth.hoa) ** years,
      homeValue: price * (1 + growth.home) ** (month / 12),
    }
  }
}

export function buildSchedule(input: ScheduleInput): Schedule {
  const { price, loan } = input
  const years: YearRow[] = []
  let payoffMonth = 0
  let miLastMonth = 0
  let month80: number | null = loan > 0 && loan <= 0.8 * price ? 0 : null

  for (const m of loanMonths(input)) {
    if (m.month % 12 === 1) {
      years.push({
        year: years.length + 1, principal: 0, extra: 0, interest: 0, mortgageInsurance: 0,
        propertyTax: 0, homeInsurance: 0, hoa: 0, total: 0, endBalance: 0, homeValue: 0, equity: 0,
      })
    }
    const row = years[years.length - 1]
    for (const k of ['principal', 'extra', 'interest', 'mortgageInsurance', 'propertyTax', 'homeInsurance', 'hoa'] as const) {
      row[k] += m[k]
      row.total += m[k]
    }
    row.endBalance = m.balance
    row.homeValue = m.homeValue
    row.equity = m.homeValue - m.balance
    if (m.mortgageInsurance > 0) miLastMonth = m.month
    if (m.principal + m.extra > 0) payoffMonth = m.month
    if (month80 === null && loan > 0 && m.balance <= 0.8 * price) month80 = m.month
  }

  const sum = (pick: (y: YearRow) => number) => years.reduce((t, y) => t + pick(y), 0)
  return {
    years, payoffMonth, miLastMonth, month80,
    totals: {
      interest: sum((y) => y.interest), principal: sum((y) => y.principal + y.extra),
      mortgageInsurance: sum((y) => y.mortgageInsurance), propertyTax: sum((y) => y.propertyTax),
      homeInsurance: sum((y) => y.homeInsurance), hoa: sum((y) => y.hoa), paid: sum((y) => y.total),
    },
  }
}
