import * as z from 'zod'
import { HOME_TYPES, type HomeType } from '@/engine/place'
import { LOAN_TERMS } from '@/engine/rates'
import { checkNumber, RANGES, type RangeField } from '@/engine/validate'

/**
 * The words agents use to talk to every tool. Units are part of each name, and the limits come from the
 * engine, so the web page and the tools accept exactly the same numbers.
 */

const number = (field: RangeField, about: string) => {
  const { min, max } = RANGES[field]
  const problem = { error: (issue: { input?: unknown }) => checkNumber(field, issue.input) ?? 'Out of range.' }
  return z.number()
    .min(min, problem).max(max, problem)
    // Catches 0.065 sent for 6.5%. Out-of-range values are already reported above.
    .refine((v) => v < min || v > max || checkNumber(field, v) === null, problem)
    .describe(about)
}

/** Percents that are often small. Under a tenth of a percent is almost certainly a fraction, such as 0.04 sent for 4%. */
export const smallPercent = (min: number, max: number, about: string) => z.number().min(min).max(max)
  .refine((v) => v === 0 || Math.abs(v) >= 0.1, { error: ({ input }) => {
    const meant = Number((Number(input) * 100).toPrecision(6))
    return `This is in percent. For ${meant}%, enter ${meant}, not ${input}.`
  } })
  .describe(about)

export const PROGRAMS = ['conventional', 'fha', 'va', 'usda', 'jumbo', 'cash'] as const

export const buyer = {
  annual_income_usd: number('annualIncome', 'Gross household income per year, before tax'),
  cash_available_usd: number('cash', 'Savings the buyer can use for the down payment, closing costs and reserves'),
  monthly_debts_usd: number('monthlyDebts', 'Minimum monthly payments on car, student, card and other loans, plus child support. Leave out rent and utilities. Default 0').optional(),
  credit_score: number('creditScore', 'FICO score. Default 740').optional(),
  first_time_buyer: z.boolean().optional().describe('True if nobody buying has owned a home in the last three years. Allows 3% down. Default false'),
  va_benefit: z.enum(['none', 'first_use', 'later_use', 'fee_exempt']).optional()
    .describe('VA home loan benefit of a veteran, service member or surviving spouse. "later_use" if used before, "fee_exempt" with VA disability pay. Default "none"'),
  usda_rural_area: z.boolean().optional().describe('True if USDA counts the address as rural, which opens a zero-down loan. Default false'),
  florida_resident: z.boolean().optional()
    .describe('Florida homes only: true if the buyer lived in Florida by December 31, 2026, which brings a far larger property tax exemption. Default false'),
}

export const place = {
  location: z.string().min(1).max(120).optional()
    .describe('Where the home is: "Austin, TX", "Travis County, TX", "78704" or "Texas". Sets property tax, home insurance, loan limits and closing costs. Default: US averages'),
  home_type: z.enum(Object.keys(HOME_TYPES) as [HomeType, ...HomeType[]]).optional()
    .describe('Changes the insurance estimate and conventional pricing. Default "house"'),
}

export const budget = {
  max_debt_to_income_percent: number('debtLimitPercent', 'Most of gross income to spend on housing plus debts. 36 is comfortable, 43 a stretch, 50 about the most lenders allow. Default 36').optional(),
  reserve_months: number('reserveMonths', 'Months of housing payments to still have in the bank after closing. Default 6').optional(),
}

export const loan = {
  loan_program: z.enum(['best', ...PROGRAMS]).optional()
    .describe('"best" tries every loan the buyer qualifies for. "cash" is a purchase without a loan. Default "best"'),
  term_years: z.literal([...LOAN_TERMS]).optional().describe('Loan length in years. Default 30'),
  interest_rate_percent: number('ratePercent', 'Yearly note rate, 6.5 for 6.5%. Send it only for a real quote. Default: this week\'s market average, adjusted for the loan, credit score and down payment').optional(),
  down_payment_percent: number('downPercent', 'Down payment as a percent of price, 20 for 20%. Send this or down_payment_usd, not both. Default: the best amount is worked out').optional(),
  down_payment_usd: number('downDollars', 'Down payment in dollars').optional(),
}

export const costs = {
  property_tax_percent: number('propertyTaxPercent', 'Yearly property tax as a percent of price, 1.8 for 1.8%. Default: the local estimate for a new buyer').optional(),
  home_insurance_annual_usd: number('insurancePerYear', 'Homeowners insurance per year. Default: the local estimate').optional(),
  hoa_monthly_usd: number('hoaPerMonth', 'HOA or condo dues per month. Default 0').optional(),
  closing_cost_percent: number('closingPercent', 'Closing costs as a percent of price. Default: an estimate for the location').optional(),
}

/** For a home with a known price, a listing's yearly tax bill can be used as is. */
export const taxBill = {
  property_tax_annual_usd: z.number().min(0).max(10_000_000).optional()
    .describe('Yearly property tax in dollars, instead of property_tax_percent. A seller\'s bill can be far too low where taxes reset at sale (CA, FL, MI, OK, NM, AR, MD)'),
}

export const homePrice = number('homePrice', 'Price of the home')

const every = z.object({
  ...buyer, annual_income_usd: buyer.annual_income_usd.optional(), cash_available_usd: buyer.cash_available_usd.optional(),
  ...place, ...budget, ...loan, ...costs, ...taxBill, home_price_usd: homePrice.optional(),
})
/** Anything any tool may be told about a purchase. */
export type Purchase = z.output<typeof every>
