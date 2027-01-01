import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { maxLtv, solveAtLtv, solveMaxPrice, type SolveSpec } from '@/engine/solver'
import golden from './fixtures/golden.json'
import { between, upTo } from './helpers/numbers'
import { runs, specArb } from './helpers/specs'

/** Statements that must hold for every buyer, taken from a separate audit of the math. */
const same = (a: SolveSpec, b: SolveSpec) => {
  expect(solveMaxPrice(b).price).toBeCloseTo(solveMaxPrice(a).price, 2)
}
/** With under a dollar left after closing costs, floating-point noise alone decides what a 0%-down buyer can do. */
const realistic = (s: SolveSpec) => fc.pre(Math.abs(s.cash - s.closingFixed) > 1)

describe('solver: invariants', () => {
  it('an extra dollar of cash and an extra dollar of fixed closing costs cancel', () => {
    fc.assert(fc.property(specArb, upTo(50_000), (s, x) => {
      realistic(s)
      same(s, { ...s, cash: s.cash + x, closingFixed: s.closingFixed + x })
    }), runs(3_000))
  })
  it('extra debt and the income that carries it cancel', () => {
    fc.assert(fc.property(specArb, upTo(3_000), (spec, x) => {
      const s = { ...spec, frontEndLimit: null }
      same(s, { ...s, monthlyDebts: s.monthlyDebts + x, monthlyIncome: s.monthlyIncome + x / s.backEndLimit! })
    }), runs(3_000))
  })
  it('the price moves smoothly with cash: never more than the leverage the loan allows', () => {
    fc.assert(fc.property(specArb.filter((s) => maxLtv(s) < 1), upTo(20_000), (s, x) => {
      const gain = solveMaxPrice({ ...s, cash: s.cash + x }).price - solveMaxPrice(s).price
      expect(gain).toBeGreaterThanOrEqual(-0.01)
      // The extra dollar covers a price that starts out under the $1 minimum purchase.
      expect(gain).toBeLessThanOrEqual(x / (1 - maxLtv(s)) + 1.01)
    }), runs(3_000))
  })
  it("using the answer's own loan as the loan limit changes nothing", () => {
    fc.assert(fc.property(specArb, (s) => {
      const { price, loan } = solveMaxPrice(s)
      fc.pre(price > 0 && loan > 0)
      expect(solveMaxPrice({ ...s, loanLimit: loan }).price).toBeCloseTo(price, 2)
    }), runs(3_000))
  })
  it('splitting a pricing tier into two identical halves changes nothing', () => {
    fc.assert(fc.property(specArb, fc.nat(4), between(0.1, 0.9), (s, pick, at) => {
      const i = pick % s.tiers.length
      const t = s.tiers[i]
      const middle = t.ltvLo + (t.ltvHi - t.ltvLo) * at
      same(s, { ...s, tiers: [...s.tiers.slice(0, i), { ...t, ltvHi: middle }, { ...t, ltvLo: middle }, ...s.tiers.slice(i + 1)] })
    }), runs(3_000))
  })
  it('within one pricing tier, dropping a rule that is not holding the price down changes nothing', () => {
    // With several tiers this can fail for good reason: a higher loan limit may open a cheaper tier elsewhere. A line where
    // larger loans are taxed more makes two tiers of one as well: with a limit just past it, crossing it may not be worth it.
    fc.assert(fc.property(specArb, (spec) => {
      const s = { ...spec, loanStep: undefined, tiers: [{ ...spec.tiers[0] }] }
      realistic(s)
      const { price, binding } = solveMaxPrice(s)
      fc.pre(price > 0 && s.loanLimit !== null && !binding.includes('loanLimit'))
      expect(solveMaxPrice({ ...s, loanLimit: null }).price).toBeCloseTo(price, 2)
    }), runs(3_000))
  })
})

describe('solver: golden cases', () => {
  it.each(golden.cases.map((c) => [c.spec.id, c] as const))('%s', (_, { spec, expect: want }) => {
    const input = spec as unknown as SolveSpec
    const found = 'fixedLtv' in spec ? solveAtLtv(input, spec.fixedLtv as number) : solveMaxPrice(input)
    // The reference searches by brute force, so allow it a tenth of a cent.
    expect(Math.abs(found.price - want.price)).toBeLessThan(0.001 * Math.max(1, want.price / 1e6))
    if (want.price > 0) expect(found.ltv).toBeCloseTo((want as { ltv: number }).ltv, 5)
  })
})
