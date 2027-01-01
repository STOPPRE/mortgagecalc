import * as z from 'zod'
import { aLoan, enough, shareOut, type Position, type ProgramId } from '@/engine'
import { PROGRAMS } from './inputs'
import { round, type Assumption, type Context } from './context'

/** The blocks every answer is built from. Whole dollars, and the parts always add up to the total. */

export const usd = z.number().describe('US dollars')
export const percent = z.number().describe('Percent, 6.5 means 6.5%')
export const program = z.enum(PROGRAMS)

export const LoanBlock = z.object({
  loan_program: program, home_price_usd: usd, down_payment_usd: usd, down_payment_percent: percent, loan_amount_usd: usd,
  financed_fee_usd: z.number().describe('Up-front FHA, VA or USDA fee added to the balance'),
  interest_rate_percent: percent, term_years: z.number(),
})
export function loanBlock(p: Position, id: ProgramId, termYears: number): z.output<typeof LoanBlock> {
  const [price, down] = [Math.round(p.price), Math.round(p.down)]
  return {
    loan_program: id, home_price_usd: price, down_payment_usd: down, down_payment_percent: round((p.down / p.price) * 100), loan_amount_usd: price - down,
    financed_fee_usd: Math.round(p.financedFee), interest_rate_percent: p.loan > 0 ? round(p.annualRate * 100, 3) : 0, term_years: p.loan > 0 ? termYears : 0,
  }
}

export const MonthlyBlock = z.object({
  principal_and_interest_usd: usd, mortgage_insurance_usd: usd, property_tax_usd: usd, home_insurance_usd: usd, hoa_usd: usd, total_usd: usd,
}).describe('First-year housing cost per month')
export function monthlyBlock({ monthly: m }: Position): z.output<typeof MonthlyBlock> {
  const [pi, mi, tax, ins, hoa] = shareOut([m.principalAndInterest, m.mortgageInsurance, m.propertyTax, m.homeInsurance, m.hoa])
  return { principal_and_interest_usd: pi, mortgage_insurance_usd: mi, property_tax_usd: tax, home_insurance_usd: ins, hoa_usd: hoa, total_usd: pi + mi + tax + ins + hoa }
}

export const CashBlock = z.object({
  down_payment_usd: usd, closing_costs_usd: usd, due_at_closing_usd: usd,
  reserves_usd: z.number().describe('Must still be in the bank after closing'), total_needed_usd: usd,
})
export function cashBlock({ cash }: Position): z.output<typeof CashBlock> {
  // Someone who has exactly these totals has enough. The down payment is shown twice, so the rounding lands on the other parts.
  const down = Math.round(cash.down)
  const due = cash.closing > 0 ? enough(cash.toClose) : down
  const total = cash.reserves > 0 ? enough(cash.total) : due
  return { down_payment_usd: down, closing_costs_usd: due - down, due_at_closing_usd: due, reserves_usd: total - due, total_needed_usd: total }
}

export const footer = {
  assumptions: z.array(z.object({
    field: z.string(), value: z.union([z.string().describe('Text'), z.number().describe('Number'), z.boolean().describe('Yes or no')]), source: z.string(), as_of: z.string().optional(),
    applies_to: z.array(z.string()).optional().describe('Labels of the scenarios it was used for, when not all of them'),
  })).describe('Every input that was not given, and what was used instead. Tell the user about the ones that matter'),
  notes: z.array(z.string()).describe('Things to know before relying on this answer'),
}
/** The same for the calculators that need no place or rate of the week, in fewer words: every conversation carries them. */
export const shortFooter = {
  assumptions: z.array(z.object({ field: z.string(), value: z.number(), source: z.string() })).describe('Inputs that were not given, and what was used instead'),
  notes: z.array(z.string()).describe('Things to know before relying on this answer'),
}
/** Which numbers are nobody's published price, for the end of every answer with a price in it. */
export const WORKED_OUT = 'Worked out from published lending rules. Our own estimates, where no number was sent: property tax, home insurance, closing costs (without owner\'s title insurance), and what score and down payment do to a conventional loan\'s rate. Mortgage insurance on conventional loans is always our own estimate.'
export const footerOf = (c: Context) => ({ assumptions: c.assumptions, notes: c.notes })

const MILESTONES = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 35, 40, 50, 60]
/** The years worth telling, unless every one was asked for: milestones, today and the last. */
export const cutShort = <T>(rows: T[], year: (row: T) => number, all = false): T[] =>
  rows.filter((row, i) => all || i === rows.length - 1 || year(row) === 0 || MILESTONES.includes(year(row)))

export const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`

/** Said the same way in every answer. */
export const words = {
  loan: (l: z.output<typeof LoanBlock>) => l.loan_amount_usd === 0 ? 'No loan: the whole price is paid at closing.'
    : `Loan: ${aLoan(l.loan_program)} of ${money(l.loan_amount_usd)} at ${l.interest_rate_percent}% for ${l.term_years} years, with ${money(l.down_payment_usd)} (${l.down_payment_percent}%) down${l.financed_fee_usd ? ` and a fee of ${money(l.financed_fee_usd)} added to the balance` : ''}.`,
  monthly: (m: z.output<typeof MonthlyBlock>) => {
    const parts = [['principal and interest', m.principal_and_interest_usd], ['mortgage insurance', m.mortgage_insurance_usd], ['property tax', m.property_tax_usd], ['home insurance', m.home_insurance_usd], ['HOA', m.hoa_usd]] as const
    return `Monthly: ${money(m.total_usd)} = ${parts.filter(([, n]) => n).map(([name, n]) => `${name} ${money(n)}`).join(' + ')}.`
  },
  cash: (c: z.output<typeof CashBlock>, months: number) =>
    `Cash needed: ${money(c.total_needed_usd)} = down payment ${money(c.down_payment_usd)} + closing costs ${money(c.closing_costs_usd)}${c.reserves_usd ? ` + ${months === 1 ? '1 month' : `${months} months`} of reserves ${money(c.reserves_usd)}` : ''}.`,
  assumed: (list: Assumption[]) => list.length
    ? `Assumed: ${list.map((a) => `${a.field} = ${a.value}${a.applies_to ? ` for ${a.applies_to.join(' and ')}` : ''}${a.as_of ? ` (week of ${a.as_of})` : ''}`).join('; ')}.` : '',
  footer: (c: Context) => [
    words.assumed(c.assumptions),
    ...c.notes.map((n) => `Note: ${n}`),
    `${WORKED_OUT} Not a loan offer.`,
  ].filter(Boolean),
}
