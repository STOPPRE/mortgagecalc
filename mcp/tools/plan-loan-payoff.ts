import * as z from 'zod'
import { comparePayoff, describePayoff, endless, PAYOFF_LIMITS as LIMITS, payoffRows, spell, type PayoffInput, type PayoffPlan } from '@/engine/payoff'
import { Fixable, round } from '../context'
import { smallPercent } from '../inputs'
import { cutShort, money, shortFooter } from '../outputs'
import { calculator } from '../tool'

const cents = (n: number) => round(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const extra = (about: string) => z.number().min(0).max(LIMITS.money.max).describe(about)
const Plan = { paid_off_after_months: z.number(), interest_usd: z.number(), paid_in_all_usd: z.number().describe('What is owed today plus the interest') }
const planBlock = (p: PayoffPlan) => ({ paid_off_after_months: p.months, interest_usd: Math.round(p.interest), paid_in_all_usd: Math.round(p.paid) })

export const planLoanPayoff = calculator({
  name: 'plan_loan_payoff',
  title: 'Plan paying off a loan',
  description: 'When a car, student, personal or other fixed-rate loan ends, what it costs in interest, and how much time and interest paying extra saves, every month or once today. '
    + 'Send what is owed, the rate, and either the years left or the monthly payment. It also lists what a few round extra amounts would save. '
    + 'Use it for "when will my car loan be paid off", "what if I pay $100 more a month" and "should I put my $2,000 bonus toward it". A credit card works too, if the same amount is paid every month. '
    + 'For a mortgage with home equity or mortgage insurance, use project_loan.',
  input: z.strictObject({
    balance_usd: z.number().min(1).max(LIMITS.money.max).describe('Owed today'),
    interest_rate_percent: smallPercent(LIMITS.rate.min, LIMITS.rate.max, 'Yearly rate, 7 for 7%'),
    years_left: z.int().min(LIMITS.years.min).max(LIMITS.years.max).optional().describe('Whole years left. Send this or monthly_payment_usd, not both. If it is not a whole number of years, send the payment'),
    monthly_payment_usd: z.number().min(0).max(LIMITS.money.max).optional().describe('What is paid every month now, without extras'),
    extra_monthly_payment_usd: extra('Extra paid toward the loan every month. Default 0').optional(),
    one_time_payment_usd: extra('Extra paid once, today. The monthly payment stays the same. Default 0').optional(),
    every_year: z.boolean().optional().describe('True for a row per year instead of milestones only'),
  }),
  output: z.object({
    monthly_payment_usd: z.number().describe('Without extras, to the cent'),
    as_agreed: z.object(Plan).describe('Without any extra payment'),
    with_extra: z.object({ ...Plan, months_saved: z.number(), interest_saved_usd: z.number() }).nullable().describe('null when no extra was sent'),
    paying_more: z.array(z.object({ more_per_month_usd: z.number(), paid_off_after_months: z.number(), months_saved: z.number(), interest_saved_usd: z.number() }))
      .describe('What a few round amounts would do, on top of everything that was sent. Savings are against the loan as agreed'),
    years: z.array(z.object({ year: z.number().describe('0 is today'), balance_usd: z.number(), interest_paid_usd: z.number(), principal_paid_usd: z.number() })).describe('With the extras that were sent, at the end of each year. Paid amounts are for that year alone'),
    ...shortFooter,
  }),
  live: false,
  async run(i) {
    const { balance_usd: balance, interest_rate_percent: ratePct, years_left: years, monthly_payment_usd: payment, extra_monthly_payment_usd: extraMonthly = 0, one_time_payment_usd: extraNow = 0 } = i
    if ((years === undefined) === (payment === undefined)) throw new Fixable('Send years_left or monthly_payment_usd, one of the two.')
    const input: PayoffInput = { balance, ratePct, terms: years !== undefined ? { years } : { payment: payment! }, extraMonthly, extraNow }
    const stuck = endless(input)
    if (stuck?.why === 'interest') {
      throw new Fixable(stuck.interest > 0 ? `The first month's interest is ${cents(stuck.interest)}. monthly_payment_usd has to be above that, or the loan never ends.` : 'monthly_payment_usd has to be above 0.')
    }
    if (stuck) throw new Fixable(`At this monthly_payment_usd the loan takes over ${LIMITS.months / 12} years. Check it, or send a higher one.`)
    const model = comparePayoff(input)
    const data = {
      monthly_payment_usd: round(model.payment),
      as_agreed: planBlock(model.agreed),
      with_extra: model.hasExtra ? { ...planBlock(model.plan), months_saved: model.monthsSaved, interest_saved_usd: Math.round(model.interestSaved) } : null,
      paying_more: model.more.map((m) => ({ more_per_month_usd: m.add, paid_off_after_months: m.months, months_saved: m.monthsSaved, interest_saved_usd: Math.round(m.interestSaved) })),
      years: cutShort(payoffRows(model.plan.points, 'year'), (r) => r.period, i.every_year)
        .map((r) => ({ year: r.period, balance_usd: Math.round(r.balance), interest_paid_usd: Math.round(r.interest), principal_paid_usd: Math.round(r.principal) })),
      assumptions: [],
      notes: [
        'The rate and the payment stay the same until the loan is gone. Fees are not counted.',
        ...(model.hasExtra ? ['Extra money only saves this much if the lender takes it off what is owed. Some loans charge for paying early.'] : []),
      ],
    }
    const text = [
      describePayoff(model, money),
      `The payment is ${cents(model.payment)} a month${extraMonthly ? `, plus ${money(extraMonthly)} extra` : ''}.`,
      model.hasExtra ? `As agreed, without extras, it would cost ${money(data.as_agreed.interest_usd)} of interest.` : '',
      ...(model.plan.months === 0 ? [] : data.paying_more.map((m) => `${money(m.more_per_month_usd)} ${model.hasExtra ? 'more on top of that' : 'more a month'}: done in ${spell(m.paid_off_after_months)}, saving ${money(m.interest_saved_usd)} of interest in all.`)),
      ...data.years.map((y) => `${y.year === 0 ? 'Today, after the one-time payment' : `Year ${y.year}`}: ${money(y.balance_usd)} still owed.`),
      ...data.notes.map((n) => `Note: ${n}`),
    ]
    return { text, data }
  },
})
