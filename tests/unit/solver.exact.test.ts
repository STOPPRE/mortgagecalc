import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { paymentFactor } from '@/engine/math'
import { solveMaxPrice } from '@/engine/solver'
import { allowed, anyDownWorks, bruteForce, specArb, runs } from './helpers/specs'

describe('payment factor', () => {
  it('matches published payments', () => {
    // $100,000 for 30 years: textbook values to the cent.
    expect(100_000 * paymentFactor(0.06, 360)).toBeCloseTo(599.55, 2)
    expect(100_000 * paymentFactor(0.065, 360)).toBeCloseTo(632.07, 2)
    expect(100_000 * paymentFactor(0.07, 360)).toBeCloseTo(665.3, 2)
    expect(100_000 * paymentFactor(0.05, 180)).toBeCloseTo(790.79, 2)
  })
  it('handles 0% and is continuous next to it', () => {
    expect(paymentFactor(0, 360)).toBe(1 / 360)
    expect(paymentFactor(1e-12, 360)).toBeCloseTo(1 / 360, 12)
  })
})

describe('solver: exactness', () => {
  it('agrees with brute force on random borrowers', () => {
    fc.assert(
      fc.property(specArb, (spec) => {
        const exact = solveMaxPrice(spec).price
        const brute = bruteForce(spec)
        // The scan only sees a grid of down payments, so it can land slightly low, never high.
        expect(brute).toBeLessThanOrEqual(exact + 1)
        expect(brute).toBeGreaterThanOrEqual(exact * 0.997 - 1)
      }),
      runs(150),
    )
  }, 120_000)

  it('always returns a purchase that obeys every rule', () => {
    fc.assert(fc.property(specArb, (spec) => {
      const s = solveMaxPrice(spec)
      if (s.price > 0) expect(allowed(spec, s.price, s.down, 0.01)).toBe(true)
    }), runs(5_000))
  })

  it('leaves nothing on the table: no down payment supports even $1 more', () => {
    fc.assert(fc.property(specArb, (spec) => {
      const s = solveMaxPrice(spec)
      expect(anyDownWorks(spec, s.price * (1 + 1e-6) + 1, 400)).toBe(false)
    }), runs(1_500))
  })

  it('names at least one binding rule whenever it finds a price', () => {
    fc.assert(fc.property(specArb, (spec) => {
      const s = solveMaxPrice(spec)
      if (s.price > 0) expect(s.binding.length + (s.atTierEdge ? 1 : 0)).toBeGreaterThan(0)
    }), runs(5_000))
  })
})
