import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { maxLtv, paymentCeiling, solveAtDownPayment, solveAtLtv, solveMaxPrice, type SolveSpec } from '@/engine/solver'
import { between } from './helpers/numbers'
import { allowed, base, specArb, tiersFrom, runs } from './helpers/specs'

describe('solver: behaves like money', () => {
  const more = (change: (s: SolveSpec, d: number) => SolveSpec, direction: 1 | -1) =>
    fc.assert(fc.property(specArb, between(0, 1), (spec, d) => {
      const before = solveMaxPrice(spec).price
      const after = solveMaxPrice(change(spec, d)).price
      if (direction === 1) expect(after).toBeGreaterThanOrEqual(before - 0.01)
      else expect(after).toBeLessThanOrEqual(before + 0.01)
    }), runs(3_000))

  it('more cash never lowers the price', () => more((s, d) => ({ ...s, cash: s.cash + d * 500_000 }), 1))
  it('more income never lowers the price', () => more((s, d) => ({ ...s, monthlyIncome: s.monthlyIncome * (1 + d) }), 1))
  it('more debt never raises the price', () => more((s, d) => ({ ...s, monthlyDebts: s.monthlyDebts + d * 2_000 }), -1))
  it('higher tax never raises the price', () => more((s, d) => ({ ...s, taxRate: s.taxRate + d * 0.02 }), -1))
  it('higher HOA never raises the price', () => more((s, d) => ({ ...s, hoaMonthly: s.hoaMonthly + d * 800 }), -1))
  it('more reserves never raise the price', () => more((s, d) => ({ ...s, reserveMonths: s.reserveMonths + d * 12 }), -1))
  it('a higher rate never raises the price', () => more((s, d) => ({
    ...s, tiers: s.tiers.map((t) => ({ ...t, annualRate: t.annualRate + d * 0.05 })),
  }), -1))

  it('scales: twice the money buys twice the house', () => {
    fc.assert(fc.property(specArb, between(0.2, 6), (spec, k) => {
      const a = solveMaxPrice(spec).price
      const b = solveMaxPrice({
        ...spec, monthlyIncome: spec.monthlyIncome * k, monthlyDebts: spec.monthlyDebts * k, cash: spec.cash * k,
        insuranceBase: spec.insuranceBase * k, hoaMonthly: spec.hoaMonthly * k, closingFixed: spec.closingFixed * k,
        loanLimit: spec.loanLimit === null ? null : spec.loanLimit * k,
        loanStep: spec.loanStep && { ...spec.loanStep, from: spec.loanStep.from * k },
      }).price
      // $10 covers the case where one side falls under the $1 minimum purchase.
      expect(Math.abs(b - a * k)).toBeLessThanOrEqual(10)
    }), runs(3_000))
  })
})

describe('solver: fixed down payments', () => {
  it('never beats the free choice, and matches it at the same LTV', () => {
    fc.assert(fc.property(specArb, between(0, 1), (spec, u) => {
      const best = solveMaxPrice(spec)
      expect(solveAtLtv(spec, u * maxLtv(spec)).price).toBeLessThanOrEqual(best.price + 0.01)
      expect(solveAtDownPayment(spec, u * spec.cash).price).toBeLessThanOrEqual(best.price + 0.01)
      if (best.price > 0) {
        expect(solveAtLtv(spec, best.ltv).price).toBeCloseTo(best.price, 2)
      }
    }), runs(3_000))
  })
  it('puts down exactly what was asked', () => {
    fc.assert(fc.property(specArb, between(0.01, 1), (spec, u) => {
      const down = u * spec.cash
      const s = solveAtDownPayment(spec, down)
      if (s.price > 0) {
        expect(s.down).toBeCloseTo(down, 2)
        expect(allowed(spec, s.price, s.down, 0.01)).toBe(true)
      }
    }), runs(5_000))
  })
})

describe('solver: regressions from the old engine', () => {
  it('uses extra cash instead of ignoring it', () => {
    const at = (cash: number) => solveMaxPrice({ ...base, monthlyIncome: 100_000 / 12, cash }).price
    expect(at(500_000)).toBeGreaterThan(at(80_000) + 200_000)
    expect(at(5_000_000)).toBeGreaterThan(at(500_000))
  })
  it('has no hidden $10M ceiling', () => {
    expect(solveMaxPrice({ ...base, monthlyIncome: 750_000, cash: 50_000_000 }).price).toBeGreaterThan(20_000_000)
  })
  it('works at 0% and at 100% LTV', () => {
    expect(solveMaxPrice({ ...base, tiers: tiersFrom([0.95], [0], [0]) }).price).toBeGreaterThan(400_000)
    const va = solveMaxPrice({ ...base, tiers: tiersFrom([1], [0], [0.065]), cash: 30_000 })
    expect(va.price).toBeGreaterThan(300_000)
  })
  it('lets a 0%-down buyer with no cash buy, when nothing requires cash', () => {
    const none = { ...base, cash: 0, reserveMonths: 0, tiers: tiersFrom([1], [0], [0.065]) }
    expect(solveMaxPrice(none).price).toBeGreaterThan(300_000)
    expect(solveMaxPrice(none).binding).toEqual(['income', 'minDown'])
    // One dollar of closing cost and there is nothing to pay it with.
    expect(solveMaxPrice({ ...none, closingFixed: 1 }).price).toBe(0)
  })
  it('returns a clean zero, never NaN, when nothing is affordable', () => {
    for (const spec of [
      { ...base, monthlyIncome: 0 }, { ...base, cash: 0 }, { ...base, monthlyDebts: 9_000 }, { ...base, hoaMonthly: 50_000 },
    ]) {
      const s = solveMaxPrice(spec)
      expect(s.price).toBe(0)
      expect(Object.values(s).some((v) => Number.isNaN(v))).toBe(false)
    }
  })
  it('knows the payment ceiling and which ratio sets it', () => {
    expect(paymentCeiling(base)).toEqual({ amount: 3_100, ratio: 'back' })
    expect(paymentCeiling({ ...base, frontEndLimit: 0.28 }).ratio).toBe('front')
  })
})
