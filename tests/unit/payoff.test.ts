import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildSchedule } from '@/engine/amortization'
import { comparePayoff, describePayoff, endless, monthAfter, PAYOFF_LIMITS, paymentOf, payoffPath, payoffRows, spell, type Loan, type PayoffInput } from '@/engine/payoff'
import { moneyWhole } from '@/components/suite/format'
import { decodeState, DEFAULT_STATE, encodeState, switchTerms, validate } from '@/components/payoff/inputs'
import { between, upTo } from './helpers/numbers'

const LOAN: PayoffInput = { balance: 30_000, ratePct: 7, terms: { years: 10 }, extraMonthly: 100, extraNow: 0 }
const sum = (points: { interest: number; principal: number }[], k: 'interest' | 'principal') => points.reduce((t, p) => t + p[k], 0)

describe('a loan as agreed', () => {
  it('matches the textbook payment and interest', () => {
    // $30,000 at 7% for 10 years: 30000 * i / (1 - (1 + i)^-120), with i = 0.07 / 12.
    const payment = (30_000 * 0.07) / 12 / (1 - (1 + 0.07 / 12) ** -120)
    expect(paymentOf(LOAN)).toBeCloseTo(payment, 8)
    const { agreed } = comparePayoff(LOAN)
    expect(agreed.months).toBe(120)
    expect(agreed.interest).toBeCloseTo(payment * 120 - 30_000, 5)
  })
  it('costs nothing at 0%', () => {
    const { agreed, interestSaved, monthsSaved } = comparePayoff({ ...LOAN, ratePct: 0, extraMonthly: 250 })
    expect([agreed.months, agreed.interest, interestSaved, monthsSaved]).toEqual([120, 0, 0, 60])
  })
  it('gives the same answer from the payment as from the years', () => {
    const byPayment = comparePayoff({ ...LOAN, terms: { payment: paymentOf(LOAN) } })
    const byYears = comparePayoff(LOAN)
    expect(byPayment.agreed.months).toBe(120)
    expect(byPayment.interestSaved).toBeCloseTo(byYears.interestSaved, 2)
  })
  it('ends on time at the largest amounts we take', () => {
    for (const ratePct of [0, 0.01, 7, PAYOFF_LIMITS.rate.max]) {
      const points = payoffPath({ balance: PAYOFF_LIMITS.money.max, ratePct, terms: { years: PAYOFF_LIMITS.years.max } })
      expect([points.length, points.at(-1)!.balance]).toEqual([481, 0])
    }
  })
})

describe('paying more', () => {
  it('agrees with the mortgage schedule, month for month', () => {
    const { plan } = comparePayoff(LOAN)
    const other = buildSchedule({
      price: 30_000, loan: 30_000, financedFee: 0, annualRate: 0.07, termMonths: 120, mi: null,
      propertyTax: 0, homeInsurance: 0, hoaMonthly: 0, growth: { home: 0, tax: 0, insurance: 0, hoa: 0 }, extraMonthly: 100,
    })
    expect(plan.months).toBe(other.payoffMonth)
    expect(plan.interest).toBeCloseTo(other.totals.interest, 2)
    payoffRows(plan.points, 'year').forEach((row, i) => {
      expect(row.interest).toBeCloseTo(other.years[i].interest, 2)
      expect(row.balance).toBeCloseTo(other.years[i].endBalance, 2)
    })
  })
  it('adds up, and never makes a loan longer or dearer', () => {
    let checked = 0
    fc.assert(fc.property(
      upTo(1_000_000).map((n) => n + 100), between(0, 36), fc.integer({ min: 1, max: 40 }), upTo(5_000), upTo(50_000), fc.boolean(),
      (balance, ratePct, years, extraMonthly, extraNow, byPayment) => {
        const terms = byPayment ? { payment: paymentOf({ balance, ratePct, terms: { years } }) * 1.001 } : { years }
        const loan: Loan = { balance, ratePct, terms }
        if (endless(loan)) return
        const model = comparePayoff({ ...loan, extraMonthly, extraNow })
        for (const { points, interest, paid } of [model.agreed, model.plan]) {
          expect(points.at(-1)!.balance).toBe(0)
          expect(Math.abs(sum(points, 'principal') - balance)).toBeLessThan(0.005)
          expect(Math.abs(paid - balance - interest)).toBeLessThan(0.005)
          for (const p of points) expect(Math.min(p.interest, p.principal)).toBeGreaterThanOrEqual(0)
        }
        expect(model.monthsSaved).toBeGreaterThanOrEqual(0)
        expect(model.interestSaved).toBeGreaterThan(-0.005)
        let before = model.interestSaved
        for (const more of model.more) {
          expect(more.interestSaved).toBeGreaterThan(before - 0.005)
          before = more.interestSaved
        }
        checked++
      },
    ))
    expect(checked).toBeGreaterThan(80)
  })
  it('can end the loan today', () => {
    const model = comparePayoff({ ...LOAN, extraNow: 50_000 })
    expect([model.plan.months, model.plan.interest, model.plan.paid]).toEqual([0, 0, 30_000])
    expect(model.interestSaved).toBe(model.agreed.interest)
    expect(describePayoff(model, moneyWhole)).toBe('Paying $30,000 today ends this loan and saves $11,799 of interest.')
  })
  it('suggests round amounts that grow', () => {
    for (const balance of [1, 90, 5_000, 30_000, 400_000, 1e9]) {
      const adds = comparePayoff({ ...LOAN, balance }).more.map((m) => m.add)
      expect(adds.length).toBeGreaterThan(0)
      expect(adds).toEqual([...new Set(adds)].sort((a, b) => a - b))
    }
    expect(comparePayoff(LOAN).more.map((m) => m.add)).toEqual([25, 50, 100, 250])
  })
})

describe('a payment that is too small', () => {
  const loan = (payment: number): Loan => ({ balance: 10_000, ratePct: 24, terms: { payment } })
  it('is told apart from one that is only slow', () => {
    // The first month's interest is $200.
    expect(endless(loan(150))).toEqual({ why: 'interest', interest: 200 })
    expect(endless(loan(200))).toEqual({ why: 'interest', interest: 200 })
    expect(endless(loan(201))).toBeNull()
    expect(endless({ balance: 1_000_000, ratePct: 0, terms: { payment: 1 } })).toEqual({ why: 'long' })
    expect(endless(LOAN)).toBeNull()
  })
})

describe('the schedule', () => {
  it('has a row for every month and for every year, with the same totals', () => {
    const { points } = comparePayoff({ ...LOAN, extraNow: 2_000 }).plan
    const [years, months] = [payoffRows(points, 'year'), payoffRows(points, 'month')]
    expect(months.length).toBe(points.length)
    expect(years.length).toBe(1 + Math.ceil(points.at(-1)!.month / 12))
    expect(years[0]).toMatchObject({ period: 0, interest: 0, principal: 2_000, balance: 28_000 })
    for (const k of ['interest', 'principal'] as const) expect(sum(years, k)).toBeCloseTo(sum(months, k), 6)
    expect(years.at(-1)!.balance).toBe(0)
  })
  it('starts with the first payment when nothing is paid today', () => {
    expect(payoffRows(comparePayoff(LOAN).plan.points, 'month')[0].period).toBe(1)
  })
})

describe('the words', () => {
  it('spell out how long', () => {
    expect([0, 1, 12, 27, 120].map(spell)).toEqual(['0 months', '1 month', '1 year', '2 years 3 months', '10 years'])
  })
  it('name the month, over the end of a year and from the last day of a month', () => {
    expect(monthAfter('2027-01-31', 1)).toBe('February 2027')
    expect(monthAfter('2027-11-05', 14)).toBe('January 2029')
  })
  it('say what paying more does', () => {
    const say = (change: Partial<PayoffInput>) => describePayoff(comparePayoff({ ...LOAN, ...change }), moneyWhole)
    expect(say({})).toBe('Paying $100 more a month ends this loan in 7 years 2 months instead of 10 years and saves $3,656 of interest.')
    expect(say({ extraMonthly: 0 })).toBe('As agreed, this loan ends in 10 years. You pay back the $30,000 and $11,799 of interest.')
    expect(say({ extraMonthly: 50, extraNow: 1_000 })).toContain('Paying $50 more a month and $1,000 today ends')
    expect(say({ extraMonthly: 0.01 })).toContain('the same month as before')
    expect(say({ ratePct: 0 })).not.toContain('saves')
  })
})

describe('the form', () => {
  it('starts with an example that works', () => {
    expect(validate(DEFAULT_STATE)).toEqual({ errors: {}, values: LOAN })
  })
  it('names each box that holds something wrong', () => {
    const wrong = (change: Partial<typeof DEFAULT_STATE>) => Object.keys(validate({ ...DEFAULT_STATE, ...change }).errors)
    expect(wrong({ balance: '' })).toEqual(['balance'])
    expect(wrong({ balance: '2000000000', rate: '51' })).toEqual(['balance', 'rate'])
    expect(wrong({ years: '41' })).toEqual(['years'])
    expect(wrong({ rate: '' })).toEqual(['rate'])
    // Only the box in sight counts.
    expect(wrong({ byPayment: true, years: '0', payment: '400' })).toEqual([])
    for (const payment of ['', '175']) expect(wrong({ byPayment: true, payment })).toEqual(['payment'])
    expect(validate({ ...DEFAULT_STATE, byPayment: true, rate: '0', payment: '0' }).errors.payment).toBe('Enter your monthly payment.')
    expect(validate({ ...DEFAULT_STATE, byPayment: true, rate: '0', payment: '1' }).errors.payment).toContain('over 100 years')
    expect(wrong({ extraMonthly: '', extraNow: '' })).toEqual([])
  })
  it('keeps the same loan when it switches to the payment', () => {
    const next = switchTerms(DEFAULT_STATE, true)
    expect(next.payment).toBe('348.33')
    expect(comparePayoff(validate(next).values!).agreed.months).toBe(120)
    expect(switchTerms({ ...DEFAULT_STATE, years: '' }, true).payment).toBe('350')
  })
  it('survives the trip through a link, which is cleaned on the way in', () => {
    const state = { ...DEFAULT_STATE, balance: '1234.56', byPayment: true, payment: '99', extraNow: '10' }
    expect(decodeState(`#${encodeState(state)}`)).toEqual(state)
    for (const other of ['', '#', '#results']) expect(decodeState(other)).toBeNull()
    expect(decodeState('#a=-5x0&r=abc&y=9999&by=nonsense')).toEqual({ ...DEFAULT_STATE, balance: '50', rate: '', years: '99' })
  })
})
