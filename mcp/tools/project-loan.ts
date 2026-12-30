import * as z from 'zod'
import { averageBalanceFactor, buildSchedule, span, type MiTerms, type ScheduleInput } from '@/engine'
import { checkNumber } from '@/engine/validate'
import { Fixable, type Assumption } from '../context'
import { smallPercent } from '../inputs'
import { footer, money, usd, words } from '../outputs'
import { calculator } from '../tool'

/** HUD ends the yearly premium after this many payments when 10% or more was put down. */
const FHA_MONTHS = 132
const MILESTONES = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 35, 40]

export const projectLoan = calculator({
  name: 'project_loan',
  title: 'Project a loan over time',
  description: 'Follows one fixed-rate mortgage from now to payoff: balance, interest, equity, when mortgage insurance ends, and how much time and interest extra payments save. '
    + 'Works for a loan the user already has (send the current balance, the years left and the payments made so far) or one they are considering. '
    + 'Use it for "what if I pay $300 extra a month", "when does my PMI end" and "how much will I still owe in 10 years".',
  input: z.strictObject({
    loan_amount_usd: z.number().min(1).max(1_000_000_000).describe('Balance owed now'),
    interest_rate_percent: z.number().min(0).max(25)
      .refine((v) => checkNumber('ratePercent', v) === null, { error: (i) => checkNumber('ratePercent', i.input) ?? 'Out of range.' }).describe('Yearly note rate, 6.5 for 6.5%'),
    years_left: z.number().min(0.25).max(40).optional().describe('Years left on the loan. Parts of a year are fine: 26.5. Default 30'),
    payments_made: z.int().min(0).max(480).optional().describe('Monthly payments already made on it. FHA insurance that ends after 11 years is counted from the first one. Default 0'),
    home_value_usd: z.number().min(1).max(1_000_000_000).optional()
      .describe('What the home was worth when it was bought: the price, or the appraisal if lower. Private mortgage insurance ends by this value, even if the home is worth more now'),
    current_home_value_usd: z.number().min(1).max(1_000_000_000).optional().describe('What the home is worth today, for equity. Default: home_value_usd'),
    monthly_mortgage_insurance_usd: z.number().min(0).max(100_000).optional().describe('Mortgage insurance paid per month now. Default 0'),
    mortgage_insurance_ends: z.enum(['at_78_percent', 'after_11_years', 'never']).optional()
      .describe('"at_78_percent" for private insurance on a conventional loan (the default). For FHA loans, "after_11_years" with 10% or more down, otherwise "never"'),
    extra_monthly_payment_usd: z.number().min(0).max(10_000_000).optional().describe('Extra paid toward the loan every month. Default 0'),
    home_growth_percent: smallPercent(-10, 15, 'Yearly change in home value, 3 for 3%. Default 0: this tool does not forecast').optional(),
    every_year: z.boolean().optional().describe('True for a row per year instead of milestones only'),
  }),
  output: z.object({
    monthly_principal_and_interest_usd: usd,
    paid_off_after_months: z.number(), total_interest_usd: usd,
    mortgage_insurance: z.object({
      total_usd: usd, ends_after_months: z.number().describe('Last month it is charged').nullable().describe('null if it lasts until payoff'),
      can_request_removal_after_months: z.number().describe('When the balance reaches 80% of what the home was worth when bought, counting extra payments. 0 = already').nullable(),
    }).nullable(),
    extra_payments: z.object({ interest_saved_usd: usd, months_saved: z.number() }).nullable(),
    years: z.array(z.object({ year: z.number(), balance_usd: usd, interest_paid_usd: usd, principal_paid_usd: usd, equity_usd: usd.nullable() })).describe('At the end of each year. Paid amounts are for that year alone'),
    ...footer,
  }),
  live: false,
  async run(i) {
    const { loan_amount_usd: loan, home_value_usd: value, extra_monthly_payment_usd: extra = 0, monthly_mortgage_insurance_usd: premium = 0, mortgage_insurance_ends: ends = 'at_78_percent' } = i
    const rate = i.interest_rate_percent / 100
    const { years_left: yearsLeft = 30 } = i
    const termMonths = Math.round(yearsLeft * 12)
    const paid = i.payments_made ?? 0
    const worth = i.current_home_value_usd ?? value
    if (premium > 0 && ends === 'at_78_percent') {
      if (value === undefined) throw new Fixable('Send home_value_usd, what the home was worth when it was bought, so the end of mortgage insurance can be worked out.')
      if (loan <= 0.78 * value) {
        throw new Fixable(`At a home value of ${money(value)} this loan is already down to ${Math.round((loan / value) * 100)}%, where private mortgage insurance has ended. `
          + 'Send what the home was worth when it was bought as home_value_usd, and today\'s value as current_home_value_usd.')
      }
    }
    if (premium > 0 && ends === 'after_11_years' && paid >= FHA_MONTHS) throw new Fixable(`After ${paid} payments, FHA insurance that lasts 11 years has ended. Check payments_made, or leave out monthly_mortgage_insurance_usd.`)
    const mi: MiTerms | null = premium === 0 ? null : ends === 'at_78_percent'
      // The law's other limit is halfway through the loan, counted from its first payment.
      ? { annualRate: (premium * 12) / loan, basis: 'original', end: { kind: 'ltv', share: 0.78, latest: (termMonths + paid) / 2 - paid } }
      : {
        annualRate: (premium * 12) / (loan * averageBalanceFactor(rate, termMonths)), basis: 'averageBalance',
        end: ends === 'never' ? { kind: 'never' } : { kind: 'months', months: FHA_MONTHS - paid },
      }
    const base: ScheduleInput = {
      price: value ?? loan, loan, financedFee: 0, annualRate: rate, termMonths, mi, propertyTax: 0, homeInsurance: 0, hoaMonthly: 0,
      growth: { home: (i.home_growth_percent ?? 0) / 100, tax: 0, insurance: 0, hoa: 0 }, extraMonthly: extra,
    }
    const s = buildSchedule(base)
    const plain = extra > 0 ? buildSchedule({ ...base, extraMonthly: 0 }) : s
    // Insurance goes by the old value, equity by today's.
    const equity = worth === undefined ? null : buildSchedule({ ...base, price: worth }).years.map((y) => y.equity)
    const payoffYear = Math.ceil(s.payoffMonth / 12)
    const rows = s.years.filter((y) => y.year <= payoffYear && (i.every_year || MILESTONES.includes(y.year) || y.year === payoffYear))
    const first = plain.years[0]
    const assumptions: Assumption[] = [
      ...(i.years_left === undefined ? [{ field: 'years_left', value: yearsLeft, source: 'Default. For a loan that is already running, send the years it has left' }] : []),
      ...(premium > 0 && i.mortgage_insurance_ends === undefined ? [{ field: 'mortgage_insurance_ends', value: ends, source: 'Default, for private insurance on a conventional loan. FHA insurance ends later or never' }] : []),
    ]
    const data = {
      monthly_principal_and_interest_usd: Math.round((first.principal + first.interest) / Math.min(12, termMonths)),
      paid_off_after_months: s.payoffMonth, total_interest_usd: Math.round(s.totals.interest),
      mortgage_insurance: mi ? {
        total_usd: Math.round(s.totals.mortgageInsurance), ends_after_months: s.miLastMonth === s.payoffMonth ? null : s.miLastMonth,
        can_request_removal_after_months: ends === 'at_78_percent' ? s.month80 : null,
      } : null,
      extra_payments: extra > 0 ? { interest_saved_usd: Math.round(plain.totals.interest - s.totals.interest), months_saved: plain.payoffMonth - s.payoffMonth } : null,
      years: rows.map((y) => ({
        year: y.year, balance_usd: Math.round(y.endBalance), interest_paid_usd: Math.round(y.interest), principal_paid_usd: Math.round(y.principal + y.extra),
        equity_usd: equity && Math.round(equity[y.year - 1]),
      })),
      assumptions,
      notes: [
        ...(mi && ends === 'at_78_percent' ? ['By law, private mortgage insurance must end when the scheduled balance reaches 78% of the original value, and can be dropped on request at 80%. Payments must be up to date.'] : []),
        ...(mi && ends === 'after_11_years' ? [paid ? `The 11 years are counted from the first payment, ${span(paid)} ago.` : 'The 11 years are counted from the first payment. For an older loan, send payments_made.'] : []),
        ...(i.home_growth_percent === undefined && worth !== undefined ? ['Equity assumes the home\'s value does not change.'] : []),
      ],
    }
    const text = [
      `${money(loan)} at ${i.interest_rate_percent}% is ${money(data.monthly_principal_and_interest_usd)} a month${extra ? `, plus ${money(extra)} extra,` : ''} and is paid off after ${span(s.payoffMonth)}, with ${money(data.total_interest_usd)} of interest.`,
      data.extra_payments ? `The extra payments save ${money(data.extra_payments.interest_saved_usd)} of interest and ${data.extra_payments.months_saved ? span(data.extra_payments.months_saved) : 'less than a month'}.` : '',
      data.mortgage_insurance ? `Mortgage insurance costs ${money(data.mortgage_insurance.total_usd)} in all and ${data.mortgage_insurance.ends_after_months === null ? 'lasts until payoff' : `ends after ${span(data.mortgage_insurance.ends_after_months)}`}.${data.mortgage_insurance.can_request_removal_after_months ? ` The balance reaches 80% after ${span(data.mortgage_insurance.can_request_removal_after_months)}, when removal can be requested.` : ''}` : '',
      ...data.years.map((y) => `Year ${y.year}: ${money(y.balance_usd)} still owed${y.equity_usd === null ? '' : `, ${money(y.equity_usd)} of equity`}.`),
      words.assumed(assumptions),
      ...data.notes.map((n) => `Note: ${n}`),
    ]
    return { text, data }
  },
})
