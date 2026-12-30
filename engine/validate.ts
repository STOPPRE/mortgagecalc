import { LOAN_TERMS } from './rates'
import type { Scenario } from './scenario'

export interface Problem {
  field: string
  message: string
}

interface Range {
  min: number
  max: number
  label: string
  unit?: '$' | '%'
  /** Percent fields only: a value above 0 but under this is almost certainly a fraction, like 0.065 for 6.5%. */
  fractionBelow?: number
  /** Bills for a whole year only: a value above 0 but under this was almost certainly meant as a percent. */
  least?: number
}

/** The one place that says which numbers make sense. Wide enough for real life, tight enough to catch slips. */
export const RANGES = {
  annualIncome: { min: 0, max: 100_000_000, label: 'Yearly income', unit: '$' },
  monthlyDebts: { min: 0, max: 1_000_000, label: 'Monthly debts', unit: '$' },
  cash: { min: 0, max: 1_000_000_000, label: 'Cash', unit: '$' },
  creditScore: { min: 300, max: 850, label: 'Credit score' },
  debtLimitPercent: { min: 5, max: 60, label: 'Debt limit', unit: '%' },
  reserveMonths: { min: 0, max: 60, label: 'Months of reserves' },
  ratePercent: { min: 0, max: 25, label: 'Interest rate', unit: '%', fractionBelow: 0.25 },
  propertyTaxPercent: { min: 0, max: 10, label: 'Property tax rate', unit: '%', fractionBelow: 0.05 },
  insurancePerYear: { min: 0, max: 1_000_000, label: 'Home insurance', unit: '$', least: 25 },
  closingPercent: { min: 0, max: 20, label: 'Closing costs', unit: '%', fractionBelow: 0.1 },
  hoaPerMonth: { min: 0, max: 100_000, label: 'HOA dues', unit: '$' },
  downPercent: { min: 0, max: 100, label: 'Down payment', unit: '%', fractionBelow: 1 },
  downDollars: { min: 0, max: 1_000_000_000, label: 'Down payment', unit: '$' },
  extraMonthly: { min: 0, max: 10_000_000, label: 'Extra payment', unit: '$' },
  yearlyRise: { min: 0, max: 15, label: 'Yearly rise', unit: '%' },
  homePrice: { min: 1_000, max: 1_000_000_000, label: 'Home price', unit: '$' },
} satisfies Record<string, Range>

export type RangeField = keyof typeof RANGES

const show = (r: Range, n: number) => {
  const text = n.toLocaleString('en-US')
  return r.unit === '$' ? `$${text}` : r.unit === '%' ? `${text}%` : text
}

export function checkNumber(field: RangeField, value: unknown): string | null {
  const r: Range = RANGES[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${r.label} needs a number.`
  if (value < r.min || value > r.max) return `${r.label} should be between ${show(r, r.min)} and ${show(r, r.max)}.`
  if (r.fractionBelow && value > 0 && value < r.fractionBelow) {
    return `${r.label} is in percent. For ${Number((value * 100).toPrecision(6))}%, enter ${Number((value * 100).toPrecision(6))}, not ${value}.`
  }
  if (r.least && value > 0 && value < r.least) return `${r.label} is for a whole year, in dollars. Enter at least ${show(r, r.least)}, or 0 for none.`
  return null
}

const NUMBERS = [
  'annualIncome', 'monthlyDebts', 'cash', 'creditScore', 'debtLimitPercent', 'reserveMonths', 'hoaPerMonth',
] as const
const OPTIONAL = ['ratePercent', 'propertyTaxPercent', 'insurancePerYear', 'closingPercent'] as const

/** Every problem with a scenario, in plain words. An empty list means it is safe to solve. */
export function checkScenario(s: Scenario): Problem[] {
  const problems: Problem[] = []
  const check = (field: RangeField, value: unknown, name: string = field) => {
    const message = checkNumber(field, value)
    if (message) problems.push({ field: name, message })
  }
  for (const f of NUMBERS) check(f, s[f])
  for (const f of OPTIONAL) if (s[f] !== null) check(f, s[f])
  if (s.down.kind === 'percent') check('downPercent', s.down.value, 'down')
  if (s.down.kind === 'dollars') check('downDollars', s.down.value, 'down')
  if (!LOAN_TERMS.includes(s.termYears)) problems.push({ field: 'termYears', message: `Loan term should be ${LOAN_TERMS.join(', ')} years.` })
  return problems
}
