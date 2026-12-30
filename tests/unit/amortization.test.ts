import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildSchedule, type MiEnd, type ScheduleInput } from '@/engine/amortization'
import { averageBalanceFactor, balanceFactor, paymentFactor } from '@/engine/math'
import { between } from './helpers/numbers'
import { evaluateHome } from '@/engine'
import { buyer, RATES } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const flat = { home: 0, tax: 0, insurance: 0, hoa: 0 }
const loan95: ScheduleInput = {
  price: 400_000, loan: 380_000, financedFee: 0, annualRate: 0.065, termMonths: 360,
  mi: { annualRate: 0.006, basis: 'original', end: { kind: 'ltv', share: 0.78 } },
  propertyTax: 7_200, homeInsurance: 2_000, hoaMonthly: 50, growth: flat,
}
const inputs = fc.record({
  price: between(50_000, 3e6), ltv: between(0.05, 1),
  rate: between(0, 0.18), term: fc.constantFrom(120, 180, 240, 360),
})

describe('amortization', () => {
  it('pays the loan back exactly, whatever the rate and term', () => {
    fc.assert(fc.property(inputs, ({ price, ltv, rate, term }) => {
      const s = buildSchedule({ ...loan95, price, loan: price * ltv, annualRate: rate, termMonths: term, mi: null })
      expect(s.totals.principal).toBeCloseTo(price * ltv, 1)
      expect(s.years.at(-1)!.endBalance).toBe(0)
      expect(s.payoffMonth).toBe(term)
      expect(s.years).toHaveLength(term / 12)
      // Two independent routes to total interest: summed monthly, and payments minus principal.
      expect(s.totals.interest).toBeCloseTo(price * ltv * (paymentFactor(rate, term) * term - 1), 0)
    }), runs(400))
  })
  it('closed-form balances match month-by-month simulation', () => {
    fc.assert(fc.property(inputs, fc.integer({ min: 0, max: 360 }), ({ rate, term }, j) => {
      const paid = Math.min(j, term)
      let b = 1
      for (let i = 0; i < paid; i++) b = b * (1 + rate / 12) - paymentFactor(rate, term)
      expect(balanceFactor(rate, term, paid)).toBeCloseTo(b, 6)
    }), runs(400))
  })
  it('drops private MI when the scheduled balance reaches 78%', () => {
    const s = buildSchedule(loan95)
    const at = (m: number) => 380_000 * balanceFactor(0.065, 360, m)
    expect(at(s.miLastMonth - 1)).toBeGreaterThan(312_000)
    expect(at(s.miLastMonth)).toBeLessThanOrEqual(312_000)
    expect(s.month80!).toBeLessThan(s.miLastMonth)
    expect(s.totals.mortgageInsurance).toBeCloseTo(190 * s.miLastMonth, 2)
  })
  it('charges FHA-style MI on the average balance, for 11 years or for life', () => {
    const fha = (end: MiEnd) => buildSchedule({ ...loan95, mi: { annualRate: 0.0055, basis: 'averageBalance', end } })
    const life = fha({ kind: 'never' })
    const eleven = fha({ kind: 'months', months: 132 })
    expect(life.miLastMonth).toBe(360)
    expect(eleven.miLastMonth).toBe(132)
    expect(life.years[0].mortgageInsurance).toBeCloseTo(380_000 * averageBalanceFactor(0.065, 360) * 0.0055, 4)
    expect(life.years[20].mortgageInsurance).toBeLessThan(life.years[0].mortgageInsurance)
    expect(eleven.years[11].mortgageInsurance).toBe(0)
  })
  it("matches HUD's own worked example of the annual premium", () => {
    // HUD Handbook 4000.1, Appendix 1.0: a $106,605 loan that includes a 2.25% up-front premium, 7.5%, 0.50% a year.
    const base = 106_605 / 1.0225
    const s = buildSchedule({ ...loan95, price: 120_000, loan: base, financedFee: base * 0.0225, annualRate: 0.075, mi: { annualRate: 0.005, basis: 'averageBalance', end: { kind: 'never' } } })
    expect(s.years[0].mortgageInsurance / 12).toBeCloseTo(43.26, 2)
    // A modern loan: $386,000 at 6.5%, 0.55% a year.
    const now = buildSchedule({ ...loan95, loan: 386_000, financedFee: 6_755, mi: { annualRate: 0.0055, basis: 'averageBalance', end: { kind: 'never' } } })
    expect([1, 2, 5, 10].map((y) => Number((now.years[y - 1].mortgageInsurance / 12).toFixed(2)))).toEqual([176.02, 173.98, 167.02, 151.92])
  })
  it('never charges private MI past the midpoint', () => {
    // At 14% the balance falls so slowly that 78% comes after the halfway mark.
    const slow = { ...loan95, loan: 388_000, annualRate: 0.14, mi: { annualRate: 0.0058, basis: 'original' as const, end: { kind: 'ltv' as const, share: 0.78 } } }
    const s = buildSchedule(slow)
    expect(388_000 * balanceFactor(0.14, 360, 180)).toBeGreaterThan(312_000)
    expect(s.miLastMonth).toBe(180)
    expect(s.years[14].mortgageInsurance).toBeCloseTo(388_000 * 0.0058, 4)
    expect(s.years[15].mortgageInsurance).toBe(0)
  })
  it('ends PMI in the month the payment schedule says, for each down payment', () => {
    // Worked out separately from the engine: a $400,000 home at 7.21% over 30 years.
    const months = [0.97, 0.95, 0.9, 0.85].map((ltv) => {
      const s = buildSchedule({ ...loan95, loan: 400_000 * ltv, annualRate: 0.0721 })
      return [s.month80, s.miLastMonth]
    })
    expect(months).toEqual([[142, 153], [133, 144], [103, 118], [62, 82]])
  })
  it('extra payments shorten the loan and cut interest', () => {
    const plain = buildSchedule(loan95)
    const fast = buildSchedule({ ...loan95, extraMonthly: 300 })
    expect(fast.payoffMonth).toBeLessThan(plain.payoffMonth)
    expect(fast.totals.interest).toBeLessThan(plain.totals.interest)
    expect(fast.totals.principal).toBeCloseTo(380_000, 1)
  })
  it('handles a cash purchase', () => {
    const s = buildSchedule({ ...loan95, loan: 0 })
    expect([s.payoffMonth, s.miLastMonth, s.totals.interest, s.totals.mortgageInsurance]).toEqual([0, 0, 0, 0])
    expect(s.years[0].equity).toBe(400_000)
  })
  it('takes its terms for a conventional loan from the engine', () => {
    const { best } = evaluateHome(buyer({ annualIncome: 200_000, cash: 100_000, program: 'conventional', down: { kind: 'percent', value: 5 } }), REAL.us, RATES, 400_000)
    expect(best!.position!.mi).toEqual({ annualRate: expect.closeTo(0.0032, 12), basis: 'original', end: { kind: 'ltv', share: 0.78 } })
  })
})
