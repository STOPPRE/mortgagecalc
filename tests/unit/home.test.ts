import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assessHome, enough, largestDown, shiftRates, smallestDown, whatItTakes, whatItTakesAt } from '@/engine/home'
import { maxLtv, priceOut, solveMaxPrice, type SolveSpec } from '@/engine/solver'
import { between } from './helpers/numbers'
import { allowed, base, runs, specArb, tiersFrom } from './helpers/specs'

const share = between(0.05, 1.8)
/** A price near what the buyer can pay, on either side of the line. */
const near = (spec: SolveSpec, u: number) => Math.max(20_000, solveMaxPrice(spec).price * u)
/** Limits are judged in pennies: a nickel more cash and about a nickel more room in the payment. */
const nickel = (spec: SolveSpec): SolveSpec => ({ ...spec, cash: spec.cash + 0.05, monthlyIncome: spec.monthlyIncome + 0.25 })

/** Each dollar down frees exactly a dollar of reserves, so rounding alone could decide. Every digit matters here. */
const EVEN: SolveSpec = {
  ...base, monthlyIncome: 65_697.325, monthlyDebts: 232.709, cash: 2_999_988, backEndLimit: 0.56999744, reserveMonths: 360, taxRate: 0.008833790000000001,
  insuranceBase: 2_161.548, insuranceRate: 0.00774922, hoaMonthly: 9.1827, closingFixed: 5_378.56, closingRate: 0.04551815, termMonths: 360,
  tiers: tiersFrom([0.9, 0.95, 1], [0, 0.000411564, 0.00043436], [0, 9.392636025257405e-155, 0.00031081599999999935]),
}

/** What we put down for someone who leaves it to us. */
const suggestDown = (spec: SolveSpec, price: number) => assessHome(spec, price).down

describe('one specific home', () => {
  it('agrees with the solver about what is affordable', () => {
    // Half the time at exactly the highest price, which often sits right on the edge of a price tier.
    fc.assert(fc.property(specArb, fc.oneof(share, fc.constant(1)), (spec, u) => {
      const price = near(spec, u)
      const said = assessHome(spec, price).affordable
      if (price <= solveMaxPrice(spec).price) expect(said).toBe(true)
      if (said) expect(solveMaxPrice(nickel(spec)).price).toBeGreaterThanOrEqual(price - 0.01)
    }), { ...runs(4_000), examples: [[EVEN, 1]] })
  })
  it('finds the true smallest and largest workable down payments', () => {
    fc.assert(fc.property(specArb, share, (spec, u) => {
      const price = near(spec, u)
      const most = largestDown(spec, price)
      const least = smallestDown(spec, price)
      const onlyCash = { ...spec, frontEndLimit: null, backEndLimit: null, loanLimit: null }
      const noCash = { ...spec, cash: Infinity }
      if (most !== null) expect(allowed(onlyCash, price, most, 0.05)).toBe(true)
      if (least !== null) expect(allowed(noCash, price, least, 0.05)).toBe(true)
      for (let i = 0; i <= 60; i++) {
        const d = price * (1 - (maxLtv(spec) * i) / 60)
        if (allowed(onlyCash, price, d)) expect(d).toBeLessThanOrEqual((most ?? -1) + 0.05)
        if (allowed(noCash, price, d)) expect(d).toBeGreaterThanOrEqual((least ?? Infinity) - 0.05)
      }
    }), runs(2_000))
  })
  it('gives requirements that are enough, and not a dollar more than needed', () => {
    fc.assert(fc.property(specArb, share, (spec, u) => {
      const price = near(spec, u)
      const need = whatItTakes(spec, price)
      const works = (s: SolveSpec) => solveMaxPrice(nickel(s)).price >= price - 0.01
      if (need.annualIncome !== null) {
        expect(works({ ...spec, monthlyIncome: need.annualIncome / 12 })).toBe(true)
        expect(solveMaxPrice({ ...spec, monthlyIncome: need.annualIncome / 12 - 1 }).price).toBeLessThan(price)
      }
      if (need.cash !== null) {
        expect(works({ ...spec, cash: need.cash })).toBe(true)
        expect(solveMaxPrice({ ...spec, cash: need.cash - 5 }).price).toBeLessThan(price)
      }
      if (need.monthlyDebts !== null && Number.isFinite(need.monthlyDebts)) {
        expect(works({ ...spec, monthlyDebts: need.monthlyDebts })).toBe(true)
        expect(solveMaxPrice({ ...spec, monthlyDebts: need.monthlyDebts + 1 }).price).toBeLessThan(price)
      }
      if (need.rateShift !== null && need.rateShift < 0.249) {
        expect(works(shiftRates(spec, need.rateShift - 1e-7))).toBe(true)
        expect(solveMaxPrice(shiftRates(spec, need.rateShift + 1e-4)).price).toBeLessThan(price)
      }
    }), runs(2_000))
  })
  it('asks for whole dollars that cover an amount, and lets half a cent pass', () => {
    expect([100, 100.004, 100.005, 100.0051, 100.4, 99.9999999].map(enough)).toEqual([100, 100, 100, 101, 101, 100])
    const seen = { whole: 0, cents: 0 }
    fc.assert(fc.property(specArb, share, fc.constantFrom(0.4, 0.5), (random, u, cents) => {
      const price = Math.round(near(random, u))
      const { cash } = whatItTakes(random, price)
      // With years of payments in reserve, half a cent of cash is worth many dollars down.
      if (!cash || random.reserveMonths > 24) return
      // About the most that is let pass, and all of it. That whole dollar has to be enough, with whole dollars down.
      const spec = { ...random, closingFixed: random.closingFixed + 1 + cents / 100 - (cash % 1) }
      const said = assessHome({ ...spec, cash: enough(whatItTakes(spec, price).cash!) }, price)
      expect(said.affordable).toBe(true)
      seen[Number.isInteger(said.down) ? 'whole' : 'cents']++
    }), runs(4_000))
    expect(seen.whole).toBeGreaterThan(2_000)
    expect(seen.cents).toBeLessThan(seen.whole / 100)
  })
  it('gives one answer when cash runs out within a hair of a pricing step', () => {
    // Lenders overlook the last hundredth of a percent of LTV. That is for amounts people type, never for our own answers.
    let near = 0
    fc.assert(fc.property(specArb, between(50_000, 1_500_000), fc.nat(), between(-2e-4, 2e-4), between(0.9, 1.1), (spec, price, pick, hair, u) => {
      const down = price * (1 - spec.tiers[pick % spec.tiers.length].ltvHi - hair)
      if (down < 0) return
      // Without reserves to free up, a buyer this close to a cheaper tier can't quite step into it.
      const all: SolveSpec = { ...spec, frontEndLimit: null, backEndLimit: null, loanLimit: null, reserveMonths: 0 }
      const short = { ...all, cash: down + all.closingFixed + all.closingRate * price }
      const said = assessHome(short, price).affordable
      if (price <= solveMaxPrice(short).price) expect(said, 'with any income').toBe(true)
      if (said) expect(solveMaxPrice(nickel(short)).price, 'with any income').toBeGreaterThanOrEqual(price - 0.01)

      const tight: SolveSpec = { ...short, backEndLimit: 0.4 }
      const income = whatItTakes(tight, price).annualIncome
      if (income === null || Math.abs(u - 1) < 1e-4) return
      near++
      expect(assessHome({ ...tight, monthlyIncome: (income * u) / 12 }, price).affordable, `${u} of the income it asks for`).toBe(u > 1)
    }), runs(4_000))
    expect(near).toBeGreaterThan(1_000)
  })
  it('takes a typed down payment that was rounded to whole dollars, the way lenders do', () => {
    // 20% of $333,333 is $66,666.60, and 5% is $16,666.65. Lenders drop the cents: LTV counts to a hundredth of a percent.
    const price = 333_333
    const spec: SolveSpec = { ...base, cash: 200_000, monthlyIncome: 20_000, tiers: tiersFrom([0.8, 0.95], [0, 0.006], [0.065, 0.065]) }
    expect(assessHome(spec, price, 66_666)).toMatchObject({ affordable: true, position: { monthly: { mortgageInsurance: 0 } } })
    expect(assessHome(spec, price, 66_600).position!.monthly.mortgageInsurance).toBeGreaterThan(100)
    expect(assessHome(spec, price, 16_666).affordable).toBe(true)
    expect(assessHome(spec, price, 16_600).affordable).toBe(false)
    for (const down of [66_666, 16_666]) {
      const income = whatItTakesAt(spec, price, down).annualIncome!
      const works = (yearly: number) => assessHome({ ...spec, monthlyIncome: yearly / 12 }, price, down).affordable
      expect([works(income - 1), works(income + 1)], `${down} down`).toEqual([false, true])
    }
    expect(whatItTakesAt(spec, price, 16_600)).toEqual({ annualIncome: null, cash: null, monthlyDebts: null, rateShift: null })
  })
  it('asks for an income that meets both limits: for housing alone, and with debts', () => {
    // As for a USDA loan. With few debts the first one takes more, and with many the second.
    for (const monthlyDebts of [0, 2_000]) {
      const spec: SolveSpec = { ...base, frontEndLimit: 0.29, backEndLimit: 0.41, monthlyDebts, cash: 100_000 }
      const works = (yearly: number) => assessHome({ ...spec, monthlyIncome: yearly / 12 }, 300_000, 60_000).affordable
      const income = whatItTakesAt(spec, 300_000, 60_000).annualIncome!
      expect([works(income - 1), works(income + 1)], `${monthlyDebts} in debts`).toEqual([false, true])
    }
  })
  it('finds a workable down payment even when the rate jumps up at 80% LTV', () => {
    const spec: SolveSpec = { ...base, cash: 400_000, reserveMonths: 0, tiers: tiersFrom([0.8, 0.95], [0, 0.001], [0.08, 0.06]) }
    const price = 440_000
    const at = (share: number) => assessHome(spec, price, price * share).affordable
    // 20% down fails on the higher rate, 19.9% down passes on the lower one.
    expect([at(0.2), at(0.199)]).toEqual([false, true])
    expect(assessHome(spec, price).affordable).toBe(true)
    // Exactly 20% down is the dear side of the line, so the suggestion has to stay under it, even after a lender drops
    // everything past the second decimal: $87,957 is 19.9902% down, an LTV of 80.00%, and $87,956 one of 80.01%.
    expect(suggestDown(spec, price)).toBe(87_956)
    expect([assessHome(spec, price, 87_957).affordable, assessHome(spec, price, 87_956).affordable]).toEqual([false, true])
  })
  it('goes on to a cheaper price tier when that takes no more cash', () => {
    // From 40% down this lender asks 6% instead of 7%. That is $160 a month less, and $960 less in six months of reserves.
    const spec = { ...base, cash: 300_000, tiers: tiersFrom([0.6, 0.95], [0, 0], [0.06, 0.07]) }
    /** With just the income for this much down at 7%. */
    const least = (down: number) => ({ ...spec, monthlyIncome: (priceOut(spec, 400_000, down - 0.5)!.monthly.total + spec.monthlyDebts) / 0.36 })
    expect([159_500, 158_500].map((down) => suggestDown(least(down), 400_000))).toEqual([160_000, 158_500])
  })
  it('suggests 20% down when cash allows, and says which rule fails when it does not fit', () => {
    const spec = { ...base, cash: 200_000, tiers: tiersFrom([0.8, 0.95], [0, 0.006], [0.065, 0.065]) }
    expect(suggestDown(spec, 380_000)).toBeCloseTo(76_000, 2)
    // A lender takes $66,666 as 20%, but it is 40 cents under. We don't pick what only passes that way.
    expect(suggestDown(spec, 333_332)).toBe(66_667)
    const no = assessHome({ ...spec, cash: 40_000 }, 700_000)
    expect(no.affordable).toBe(false)
    expect(no.checks.filter((c) => !c.ok).map((c) => c.rule)).toEqual(expect.arrayContaining(['backRatio', 'cash']))
  })
})
