import { DEFAULT_SCENARIO, evaluate, INSURANCE_INDEX, LOAN_TERMS, placeOf, RULES, type Decider, type RatesByTerm } from '@/engine'
import { toHash } from '@/lib/link'
import { getArea } from '@/server/places'

/** A rate for the example. It stays the same, because this page is made when the site is built and would show an old week's. */
const RATE = 6.5
const INCOMES = Array.from({ length: 21 }, (_, i) => 50_000 + i * 10_000)

export interface MortgageExample {
  rate: number
  cash: number
  debts: number
  steps: { income: number; price: number; decidedBy: Decider; href: string }[]
  /** What the agencies want to see wherever their data is used. */
  notices: string[]
}

export function mortgageExample(): MortgageExample {
  const area = getArea('us')!
  const place = placeOf(area, INSURANCE_INDEX.latest.value)
  const rates = Object.fromEntries(LOAN_TERMS.map((term) => [term, RATE / 100])) as RatesByTerm
  const { cash, monthlyDebts: debts } = DEFAULT_SCENARIO
  return {
    rate: RATE, cash, debts,
    steps: INCOMES.map((annualIncome) => {
      const scenario = { ...DEFAULT_SCENARIO, annualIncome, ratePercent: RATE }
      const { best, decidedBy } = evaluate(scenario, place, rates)
      const hash = toHash({ scenario, areaId: area.id, homePrice: null, extra: 0, rise: 0 })
      return { income: annualIncome, price: best?.price ?? 0, decidedBy, href: `/mortgage#${hash}` }
    }),
    notices: [
      RULES.loanLimits.notice,
      `Home insurance follows an index of the Bureau of Labor Statistics, retrieved ${new Date(INSURANCE_INDEX.latest.retrieved).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })}. ${INSURANCE_INDEX.notice}`,
    ],
  }
}
