import fc from 'fast-check'
import { maxLtv, priceOut, type PricingTier, type SolveSpec } from '@/engine/solver'
import { between, upTo } from './numbers'

/** The seed is pinned so a failure can always be replayed. FC_SEED tries others; FC_SCALE=20 runs 20x the cases. */
// FC_QUICK_FAIL skips shrinking: useful when only pass/fail matters, as in bug-injection runs.
fc.configureGlobal({ seed: Number(process.env.FC_SEED ?? 20261227), endOnFailure: Boolean(process.env.FC_QUICK_FAIL) })
export const runs = (n: number) => ({
  numRuns: Math.round(n * (Number(process.env.FC_SCALE) || 1)),
  // Give up on simplifying a failing case after a while, and never let a slow run pass with fewer cases than asked for.
  // The heaviest test takes 8 seconds on a desktop computer. A busy or slow one needs several times that.
  interruptAfterTimeLimit: 50_000 * Math.max(1, Number(process.env.FC_SCALE) || 1),
  markInterruptAsFailure: true,
})

/** Turn PMI-style bands into contiguous tiers. */
export function tiersFrom(edges: number[], mi: number[], rates: number[], fee = 0): PricingTier[] {
  return edges.map((hi, i) => ({
    ltvLo: i === 0 ? 0 : edges[i - 1], ltvHi: hi, annualRate: rates[i], miRate: mi[i], financedFeeRate: fee,
  }))
}

export const base: SolveSpec = {
  monthlyIncome: 10_000, monthlyDebts: 500, cash: 80_000,
  frontEndLimit: null, backEndLimit: 0.36, reserveMonths: 6,
  taxRate: 0.018, insuranceBase: 0, insuranceRate: 0.005, hoaMonthly: 0,
  closingFixed: 0, closingRate: 0, termMonths: 360, loanLimit: null,
  tiers: tiersFrom([0.95], [0], [0.065]),
}

/** Everything a random but legal borrower can look like. */
export const specArb: fc.Arbitrary<SolveSpec> = fc.record({
  monthlyIncome: fc.oneof(between(1_000, 15_000), between(1_000, 120_000)),
  monthlyDebts: fc.oneof(between(0, 500), between(0, 6_000)),
  cash: upTo(3_000_000),
  frontEndLimit: fc.option(between(0.2, 0.5), { nil: null }),
  backEndLimit: between(0.25, 0.57),
  // Past roughly 150 months, a bigger down payment frees more reserves than it costs and the cash rule flips.
  reserveMonths: fc.oneof({ weight: 5, arbitrary: fc.integer({ min: 0, max: 24 }) }, { weight: 1, arbitrary: fc.integer({ min: 100, max: 400 }) }),
  taxRate: between(0, 0.035),
  insuranceBase: between(0, 3_000),
  insuranceRate: between(0, 0.02),
  hoaMonthly: between(0, 900),
  closingFixed: between(0, 8_000),
  closingRate: between(0, 0.05),
  // Points and taxes on the mortgage. A larger loan can be taxed more on all of it.
  closingLoanRate: fc.oneof(fc.constant(0), between(0, 0.06)),
  mortgageTaxRate: fc.oneof(fc.constant(0), between(0, 0.03)),
  loanStep: fc.option(fc.record({ from: between(60_000, 900_000), rate: between(0.0005, 0.02) }), { nil: undefined, freq: 2 }),
  termMonths: fc.constantFrom(120, 180, 240, 360),
  loanLimit: fc.option(between(100_000, 1_300_000), { nil: null }),
  tiers: fc.tuple(
    fc.constantFrom([0.8, 0.85, 0.9, 0.95, 0.97], [0.9, 0.95, 0.965], [0.8], [0.9, 0.95, 1]),
    fc.array(between(0, 0.004), { minLength: 5, maxLength: 5 }),
    // Rates move up OR down between tiers: real lenders often price >80% LTV loans lower.
    fc.array(between(-0.004, 0.004), { minLength: 5, maxLength: 5 }),
    between(0, 0.11),
    fc.constantFrom(0, 0.0175, 0.01, 0.033),
  ).map(([edges, steps, wiggle, rate, fee]) => {
    let mi = 0
    return tiersFrom([...edges], edges.map((_, i) => (i === 0 ? 0 : (mi += steps[i]))), edges.map((_, i) => Math.max(0, rate + wiggle[i])), fee)
  }),
})

/** Independent check of the raw lending rules. Shares nothing with the solver's algebra. */
export function allowed(spec: SolveSpec, price: number, down: number, slack = 0): boolean {
  const pos = priceOut(spec, price, down)
  if (!pos) return false
  const front = spec.frontEndLimit === null || pos.monthly.total <= spec.frontEndLimit * spec.monthlyIncome + slack
  const back = spec.backEndLimit === null || pos.monthly.total + spec.monthlyDebts <= spec.backEndLimit * spec.monthlyIncome + slack
  return front && back && pos.cash.total <= spec.cash + slack && (spec.loanLimit === null || pos.loan <= spec.loanLimit + slack)
}

/** Dense scan over down payments, including both sides of every tier edge. */
export function anyDownWorks(spec: SolveSpec, price: number, steps = 1500): boolean {
  const top = maxLtv(spec)
  for (let i = 0; i <= steps; i++) if (allowed(spec, price, price * (1 - (top * i) / steps))) return true
  for (const t of spec.tiers) for (const x of [t.ltvHi, t.ltvLo + 2e-6]) if (allowed(spec, price, price * (1 - x))) return true
  // Right under the line where the tax on the whole mortgage rises. A fee that is added to the loan counts too.
  return spec.loanStep !== undefined && spec.tiers.some((t) => {
    const down = price - spec.loanStep!.from / (1 + t.financedFeeRate) + 0.01
    return down > 0 && allowed(spec, price, down)
  })
}

/** Max price by bisection over price with a brute-force inner search. */
export function bruteForce(spec: SolveSpec): number {
  let lo = 0
  let hi = 5e7
  for (let i = 0; i < 60 && hi - lo > 0.25; i++) {
    const mid = (lo + hi) / 2
    if (anyDownWorks(spec, mid)) lo = mid
    else hi = mid
  }
  return lo
}
