import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildSchedule } from '@/engine/amortization'
import { holdings, leads, NO_GROWTH, scheduleOf } from '@/engine/ownership'
import { placeOf } from '@/engine/locations'
import { evaluate, evaluateHome, type Scenario } from '@/engine/scenario'
import { fillUnknowns } from '@/engine/unknowns'
import { reachIn } from '@/engine/where'
import { countyAreas, getArea } from '@/server/places'
import { apply } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { runs } from './helpers/specs'

const home = (s: Partial<Scenario>, price = 400_000) => evaluateHome(buyer({ annualIncome: 300_000, cash: 300_000, ...s }), PLACE, RATES, price).best!.position!

describe('owning a home over time', () => {
  const input = fc.record({
    price: between(80_000, 2e6), down: between(0, 1),
    rate: between(0, 0.14), term: fc.constantFrom(120, 180, 240, 360), months: fc.integer({ min: 0, max: 400 }),
    closing: between(0, 40_000), extra: fc.oneof(fc.constant(0), between(0, 3_000)),
    grow: between(-0.05, 0.1), costs: between(0, 0.08), earns: fc.oneof(fc.constant(0), between(0, 0.1)),
  })

  it('matches a bank statement kept by hand', () => {
    fc.assert(fc.property(input, ({ price, down, rate, term, months, closing, extra, grow, costs, earns }) => {
      const loan = price * (1 - down)
      const growth = { home: grow, tax: costs, insurance: costs, hoa: costs }
      const got = holdings({ price, loan, financedFee: 0, annualRate: rate, termMonths: term, mi: null, propertyTax: 6_000, homeInsurance: 1_800, hoaMonthly: 40, growth, extraMonthly: extra }, price * down + closing, months, earns).at(-1)!

      // The payment that clears the loan, found by trial instead of by formula.
      const left = (pay: number) => { let b = loan; for (let i = 0; i < term; i++) b = b * (1 + rate / 12) - pay; return b }
      let [lo, hi] = [0, loan]
      for (let i = 0; i < 90; i++) { const mid = (lo + hi) / 2; if (left(mid) > 0) lo = mid; else hi = mid }

      let owed = loan, spent = price * down + closing, account = spent, interest = 0
      for (let m = 0; m < months; m++) {
        const charge = (owed * rate) / 12
        const pay = Math.min(owed + charge, m < term ? hi + extra : 0)
        const other = (6_000 + 1_800 + 480) / 12 * (1 + costs) ** Math.floor(m / 12)
        owed = owed + charge - pay
        interest += charge
        spent += pay + other
        account = account * (1 + earns / 12) + pay + other
      }
      const worth = price * (1 + grow) ** (months / 12)
      const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), what).toBeLessThan(0.02 + 1e-7 * Math.abs(b))
      near(got.balance, owed, 'balance')
      near(got.interest, interest, 'interest')
      near(got.paid, spent, 'paid')
      near(got.equity, worth - owed, 'equity')
      near(got.netCost, account - (worth - owed), 'net cost')
    }), runs(250))
  })

  it('agrees with the yearly schedule', () => {
    const p = home({ program: 'conventional', down: { kind: 'percent', value: 5 } })
    const s = scheduleOf(p, 30, { home: 0.03, tax: 0.02, insurance: 0.05, hoa: 0 })
    const years = buildSchedule(s).years
    const held = holdings(s, p.cash.toClose, 360)
    for (const y of [1, 7, 12, 30]) {
      expect(held[y * 12].balance).toBeCloseTo(years[y - 1].endBalance, 4)
      expect(held[y * 12].equity).toBeCloseTo(years[y - 1].equity, 4)
      expect(held[y * 12].paid - p.cash.toClose).toBeCloseTo(years.slice(0, y).reduce((t, r) => t + r.total, 0), 3)
    }
  })

  it('keeps charging tax and insurance after the loan is gone', () => {
    const p = home({ program: 'conventional', termYears: 10, down: { kind: 'percent', value: 20 } })
    const held = holdings(scheduleOf(p, 10), 0, 132)
    expect(held[120].balance).toBe(0)
    expect(held[132].paid - held[120].paid).toBeCloseTo(12 * (p.monthly.propertyTax + p.monthly.homeInsurance), 6)
  })

  it('finds the month discount points pay for themselves', () => {
    const at = (rate: number) => home({ program: 'conventional', ratePercent: rate, down: { kind: 'percent', value: 20 } })
    const [plain, bought] = [at(7), at(6.75)]
    const cost = 0.01 * bought.loan
    const a = holdings(scheduleOf(bought, 30), bought.cash.toClose + cost, 360)
    const b = holdings(scheduleOf(plain, 30), plain.cash.toClose, 360)
    const [{ from: month, to }] = leads(a, b)
    // $3,200 of points against about $54 a month in payment and faster payoff.
    expect(month).toBeGreaterThan(40)
    expect(month).toBeLessThan(60)
    expect(a[month].netCost).toBeLessThan(b[month].netCost)
    expect(a[month - 1].netCost).toBeGreaterThanOrEqual(b[month - 1].netCost - 1)
    expect(to).toBeNull()
    expect(leads(b, b)).toEqual([])
    // The one that takes less cash leads from closing day, and only until then.
    expect(leads(b, a)).toEqual([{ from: 0, to: month - 1 }])
  })
})

describe('what a buyer would need', () => {
  const unknowns = fc.constantFrom({ income: true, cash: false }, { income: false, cash: true }, { income: true, cash: true })
  const MARKET = { 10: 6.84, 15: 6.67, 20: 6.9, 30: 7.2 }

  it('gives numbers a lender accepts, and would turn down $50 less', () => {
    let solved = 0
    fc.assert(fc.property(scenarioArb, placeArb, unknowns, between(60_000, 1.6e6), (s, place, unknown, price) => {
      const filled = fillUnknowns(s, unknown, place, RATES, price)
      if (!filled) return
      solved++
      const best = evaluateHome(filled, place, RATES, price).best!
      expect(best.affordable, `${JSON.stringify(filled)} at ${price}`).toBe(true)
      const { program, position } = best
      expect(apply(program, filled, place, MARKET[s.termYears], price, position!.down, undefined, filled.down.kind !== 'best' || Number.isInteger(position!.down)).approved).toBe(true)

      const passes = (change: Partial<Scenario>) => {
        const less = { ...filled, ...change }
        const { best, offers } = evaluateHome(less, place, RATES, price)
        return s.program === 'best' ? offers.some((o) => o.program !== 'cash' && o.affordable) : best!.affordable
      }
      if (unknown.income && filled.annualIncome > 50) expect(passes({ annualIncome: filled.annualIncome - 50 }), 'less income').toBe(false)
      if (unknown.cash && filled.cash > 50) expect(passes({ cash: filled.cash - 50 }), 'less cash').toBe(false)
    }), runs(250))
    expect(solved).toBeGreaterThan(100)
  })

  it('answers "what salary do I need" for a known home', () => {
    const filled = fillUnknowns(buyer({ program: 'conventional', monthlyDebts: 0 }), { income: true, cash: true }, PLACE, RATES, 400_000)!
    // 20% down when nothing else is known.
    expect(filled.down).toEqual({ kind: 'percent', value: 20 })
    const p = evaluateHome(filled, PLACE, RATES, 400_000).best!.position!
    expect(p.down).toBeCloseTo(80_000, 6)
    expect(filled.annualIncome).toBe(Math.ceil((p.monthly.total * 12) / 0.36))
    expect(filled.cash).toBe(Math.ceil(p.cash.total))
  })

  it('says when no income is enough', () => {
    expect(fillUnknowns(buyer({ cash: 2_000 }), { income: true, cash: false }, PLACE, RATES, 400_000)).toBeNull()
  })

  it('keeps a USDA loan possible when income is unknown', () => {
    const filled = fillUnknowns(buyer({ program: 'usda', usdaArea: true }), { income: true, cash: true }, PLACE, RATES, 250_000)!
    expect(evaluateHome(filled, PLACE, RATES, 250_000).best).toMatchObject({ program: 'usda', affordable: true })
  })
})

describe('where a budget goes furthest', () => {
  it('matches a full solve and a hand count of homes, county by county', () => {
    const areas = countyAreas(['TX'])
    expect(areas).toHaveLength(254)
    const s = buyer({ annualIncome: 120_000, cash: 70_000 })
    const all = reachIn(s, areas, RATES)
    const travis = all.find((r) => r.area.id === 'travis-county-tx')!
    expect(travis.area).toEqual(getArea('travis-county-tx'))
    const { values, valueIndex, medianValue } = travis.area
    expect(travis.typical).toBeCloseTo(medianValue! * valueIndex, 6)
    // Every bracket that ends below the price counts in full, and none that starts above it does.
    const edges = [0, 1e4, 1.5e4, 2e4, 2.5e4, 3e4, 3.5e4, 4e4, 5e4, 6e4, 7e4, 8e4, 9e4, 1e5, 1.25e5, 1.5e5, 1.75e5, 2e5, 2.5e5, 3e5, 4e5, 5e5, 7.5e5, 1e6, 1.5e6, 2e6]
    const total = values.reduce((a, b) => a + b, 0)
    const sure = values.filter((_, i) => edges[i + 1] * valueIndex <= travis.price).reduce((a, b) => a + b, 0)
    const possible = values.filter((_, i) => edges[i] * valueIndex <= travis.price).reduce((a, b) => a + b, 0)
    expect(travis.share).toBeGreaterThanOrEqual(sure / total)
    expect(travis.share).toBeLessThanOrEqual(possible / total)
  })

  it('names the loan a price takes, and none where it takes none', () => {
    const areas = countyAreas(['TX'])
    const seen = { loan: 0, none: 0 }
    for (const change of [{ annualIncome: 120_000, cash: 70_000 }, { annualIncome: 60_000, cash: 1_500_000, program: 'fha', debtLimitPercent: 50 }, { annualIncome: 30_000, cash: 330_000, program: 'usda', usdaArea: true }] as const) {
      const s = buyer(change)
      for (const { area, program, debtRatio, price } of reachIn(s, areas, RATES)) {
        const best = evaluate(s, placeOf(area), RATES).best!
        expect(price, area.label).toBe(best.price)
        expect(program, area.label).toBe(best.position!.loan ? best.program : null)
        if (program) expect(debtRatio, area.label).toBeCloseTo(best.position!.backRatio, 4)
        seen[program ? 'loan' : 'none']++
      }
    }
    expect(seen.loan).toBeGreaterThan(250)
    expect(seen.none).toBeGreaterThan(250)
  })

  it('covers the country in well under a second', () => {
    const areas = countyAreas()
    const start = performance.now()
    const all = reachIn(buyer({}), areas, RATES)
    expect(performance.now() - start).toBeLessThan(700)
    expect(all).toHaveLength(3_221)
    expect(new Set(areas.map((a) => a.id)).size).toBe(3_221)
    for (const r of all) expect(r.share >= 0 && r.share <= 1 && r.price > 0, r.area.label).toBe(true)
  })
})
