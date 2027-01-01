/** The tools for growth, loan payoff and starting early or late, through a real client. They have to say what the pages say. */
import type { Client } from '@modelcontextprotocol/client'
import { beforeAll, describe, expect, it } from 'vitest'
import { compareGrowth } from '@/engine/growth'
import { comparePayoff } from '@/engine/payoff'
import { compareStart } from '@/engine/start'
import * as growthPage from '@/components/growth/inputs'
import * as payoffPage from '@/components/payoff/inputs'
import * as startPage from '@/components/start/inputs'
import { ask, connect } from './helpers/agent'

let client: Client
beforeAll(async () => { client = await connect() })
const ok = async (name: string, input: Record<string, unknown>) => {
  const r = await ask(client, name, input)
  expect(r.isError, r.text).toBe(false)
  expect(r.text).not.toMatch(/undefined|NaN|Infinity|\[object/)
  return r
}

describe('project_growth', () => {
  const PLAN = { years: 20, starting_amount_usd: 10_000, monthly_contribution_usd: 500, annual_return_percent: 5 }
  it('gives the answer of the page’s own example', async () => {
    const page = compareGrowth(growthPage.validate(growthPage.DEFAULT_STATE).values!)
    const { data, text } = await ok('project_growth', { ...PLAN, compare_with: { annual_return_percent: 8 } })
    expect(data.plans.map((p: { final_balance_usd: number }) => p.final_balance_usd)).toEqual(page.scenarios.map((s) => Math.round(s.summary.finalBalance)))
    expect(data.difference).toEqual({ ahead: 'Plan 2', by_usd: Math.round(page.gap) })
    expect(text).toContain('Plan 1 reaches $232,643 and Plan 2 reaches $343,778.')
  })
  it('tells a single plan once', async () => {
    const { data, text } = await ok('project_growth', PLAN)
    expect(data.plans).toHaveLength(1)
    expect(data.difference).toBeNull()
    expect(data.plans[0]).toMatchObject({ final_balance_usd: 232_643, put_in_usd: 130_000, growth_usd: 102_643, growth_percent: 79 })
    expect(text).toMatch(/^After 20 years, this plan reaches \$232,643\.\n/)
    expect(data.plans[0].years.map((y: { year: number }) => y.year)).toEqual([1, 2, 3, 5, 7, 10, 15, 20])
    expect((await ok('project_growth', { ...PLAN, every_year: true })).data.plans[0].years).toHaveLength(20)
  })
  it('takes inflation out when told, and says which dollars it means', async () => {
    const [future, today] = [await ok('project_growth', PLAN), await ok('project_growth', { ...PLAN, inflation_percent: 3 })]
    expect([future.data.dollars, today.data.dollars]).toEqual(['future', 'today'])
    expect(today.data.plans[0].final_balance_usd).toBe(Math.round(232_643.24 / 1.03 ** 20))
    expect(future.data.assumptions.map((a: { field: string }) => a.field)).toEqual(['inflation_percent'])
    expect(today.data.assumptions).toEqual([])
  })
  it('calls a loss a loss', async () => {
    expect((await ok('project_growth', { years: 5, starting_amount_usd: 1_000, annual_return_percent: -10 })).text).toMatch(/a loss of \$\d+/)
  })
})

describe('plan_loan_payoff', () => {
  const LOAN = { balance_usd: 30_000, interest_rate_percent: 7, years_left: 10 }
  it('gives the answer of the page’s own example', async () => {
    const page = comparePayoff(payoffPage.validate(payoffPage.DEFAULT_STATE).values!)
    const { data, text } = await ok('plan_loan_payoff', { ...LOAN, extra_monthly_payment_usd: 100 })
    expect(data.with_extra).toMatchObject({ paid_off_after_months: page.plan.months, months_saved: 34, interest_saved_usd: 3_656 })
    expect(data.as_agreed).toMatchObject({ paid_off_after_months: 120, interest_usd: Math.round(page.agreed.interest) })
    expect(data.paying_more.map((m: { more_per_month_usd: number }) => m.more_per_month_usd)).toEqual(page.more.map((m) => m.add))
    expect(text).toContain('instead of 10 years and saves $3,656 of interest.')
    expect(data.years.at(-1)).toMatchObject({ year: 8, balance_usd: 0 })
  })
  it('goes by the payment as well as by the years', async () => {
    const byYears = (await ok('plan_loan_payoff', LOAN)).data
    expect(byYears).toMatchObject({ monthly_payment_usd: 348.33, with_extra: null })
    const byPayment = (await ok('plan_loan_payoff', { balance_usd: 30_000, interest_rate_percent: 7, monthly_payment_usd: 350 })).data
    expect(byPayment.as_agreed.paid_off_after_months).toBe(120)
    expect(byPayment.as_agreed.interest_usd).toBeLessThan(byYears.as_agreed.interest_usd)
  })
  it('agrees with project_loan about the same loan', async () => {
    const one = (await ok('plan_loan_payoff', { balance_usd: 300_000, interest_rate_percent: 6, years_left: 30, extra_monthly_payment_usd: 300 })).data
    const other = (await ok('project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6, extra_monthly_payment_usd: 300 })).data
    expect(one.with_extra).toMatchObject({ paid_off_after_months: other.paid_off_after_months, interest_usd: other.total_interest_usd, months_saved: other.extra_payments.months_saved, interest_saved_usd: other.extra_payments.interest_saved_usd })
  })
  it('counts money paid today, even all of it', async () => {
    const some = await ok('plan_loan_payoff', { ...LOAN, one_time_payment_usd: 5_000 })
    expect(some.data.years[0]).toEqual({ year: 0, balance_usd: 25_000, interest_paid_usd: 0, principal_paid_usd: 5_000 })
    const all = await ok('plan_loan_payoff', { ...LOAN, one_time_payment_usd: 30_000 })
    expect(all.data.with_extra).toMatchObject({ paid_off_after_months: 0, interest_usd: 0 })
    expect(all.text).toMatch(/^Paying \$30,000 today ends this loan/)
  })
})

describe('compare_start_ages', () => {
  const AGES = { early_start_age: 25, early_stop_age: 35, late_start_age: 35, monthly_amount_usd: 300, annual_return_percent: 7 }
  it('gives the answer of the page’s own example', async () => {
    const page = compareStart(startPage.validate(startPage.DEFAULT_STATE).values!)
    const { data, text } = await ok('compare_start_ages', AGES)
    expect(data).toMatchObject({
      compared_at_age: 65, ahead: 'early', ahead_by_usd: Math.round(page.gap), late_passes_early_at_age: null, late_monthly_to_end_level_usd: 345.46,
      early: { put_in_usd: 36_000, final_balance_usd: 421_453 }, late: { put_in_usd: 108_000, final_balance_usd: 365_991 },
    })
    expect(data.never_stopping.map((w: { final_balance_usd: number }) => w.final_balance_usd)).toEqual(page.waits.map((w) => Math.round(w.finalBalance)))
    expect(text).toContain('Early finishes $55,461 ahead.')
    expect(data.ages.at(-1)).toEqual({ age: 65, early_balance_usd: 421_453, late_balance_usd: 365_991 })
  })
  it('says when the late one passes, and lets amounts differ', async () => {
    expect((await ok('compare_start_ages', { ...AGES, late_start_age: 30 })).data).toMatchObject({ ahead: 'late', late_passes_early_at_age: 47 })
    expect((await ok('compare_start_ages', { ...AGES, late_monthly_amount_usd: 600 })).data).toMatchObject({ ahead: 'late', late: { monthly_amount_usd: 600 } })
    const nothing = await ok('compare_start_ages', { ...AGES, monthly_amount_usd: 0, late_monthly_amount_usd: 100 })
    expect(nothing.data).toMatchObject({ ahead: 'late', never_stopping: [], late_monthly_to_end_level_usd: 0 })
  })
  it('names the day whose dollars it means', async () => {
    const { data, text } = await ok('compare_start_ages', { ...AGES, inflation_percent: 3 })
    expect(data.dollars).toBe('early_start')
    expect(text).toContain('in the dollars of age 25')
  })
})

describe('mistakes an agent can fix', () => {
  const [growth, loan] = [{ years: 10, annual_return_percent: 7 }, { balance_usd: 10_000, interest_rate_percent: 12 }]
  const ages = { early_start_age: 25, early_stop_age: 35, late_start_age: 35, monthly_amount_usd: 300, annual_return_percent: 7 }
  it.each<[string, string, Record<string, unknown>, RegExp]>([
    ['a return sent as a fraction', 'project_growth', { ...growth, monthly_contribution_usd: 100, annual_return_percent: 0.07 }, /For 7%, enter 7, not 0\.07/],
    ['no money', 'project_growth', growth, /starting_amount_usd, monthly_contribution_usd or both/],
    ['two plans with one name', 'project_growth', { ...growth, monthly_contribution_usd: 100, label: 'A', compare_with: { annual_return_percent: 5, label: 'A' } }, /own label/],
    ['too many years', 'project_growth', { ...growth, years: 90, monthly_contribution_usd: 100 }, /years/],
    ['neither years nor payment', 'plan_loan_payoff', loan, /years_left or monthly_payment_usd/],
    ['both', 'plan_loan_payoff', { ...loan, years_left: 5, monthly_payment_usd: 300 }, /one of the two/],
    ['a payment under the interest', 'plan_loan_payoff', { ...loan, monthly_payment_usd: 90 }, /first month's interest is \$100\.00/],
    ['a payment that takes forever', 'plan_loan_payoff', { ...loan, monthly_payment_usd: 100.0005 }, /never ends/],
    ['a payment that takes too long', 'plan_loan_payoff', { balance_usd: 100_000, interest_rate_percent: 0, monthly_payment_usd: 10 }, /over 100 years/],
    ['no payment', 'plan_loan_payoff', { balance_usd: 100_000, interest_rate_percent: 0, monthly_payment_usd: 0 }, /above 0/],
    ['stopping before starting', 'compare_start_ages', { ...ages, early_stop_age: 20 }, /early_stop_age has to be over/],
    ['the late one first', 'compare_start_ages', { ...ages, late_start_age: 25 }, /late_start_age has to be over/],
    ['a late start after the end', 'compare_start_ages', { ...ages, late_start_age: 70 }, /compare_at_age \(65\)/],
    ['an end before the early one stops', 'compare_start_ages', { ...ages, early_stop_age: 50, compare_at_age: 45 }, /early_stop_age or later/],
    ['nothing put in', 'compare_start_ages', { ...ages, monthly_amount_usd: 0 }, /above 0/],
  ])('%s', async (_, tool, input, message) => {
    const r = await ask(client, tool, input)
    expect(r.isError, r.text).toBe(true)
    expect(r.text).toMatch(message)
  })
})
