import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { explain } from '@/engine/explain'
import { buyingPowerHistory } from '@/engine/history'
import { rankLevers } from '@/engine/levers'
import { buildPrograms } from '@/engine/programs'
import { shiftMarket } from '@/engine/rates'
import { borrowerOf, evaluate, evaluateHome, maxPrice, type Scenario } from '@/engine/scenario'
import { apply } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb, typedDown } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const price = (s: Scenario, place = PLACE, rates = RATES) => evaluate(s, place, rates).best?.price ?? 0

describe('across every program, more money is never worse', () => {
  const never = (change: (s: Scenario, d: number) => Scenario, direction: 1 | -1) =>
    fc.assert(fc.property(scenarioArb, placeArb, between(0, 1), (s, place, d) => {
      const [before, after] = [price(s, place), price(change(s, d), place)]
      if (direction === 1) expect(after).toBeGreaterThanOrEqual(before - 1)
      else expect(after).toBeLessThanOrEqual(before + 1)
    }), runs(1_500))

  it('cash', () => never((s, d) => ({ ...s, cash: s.cash + d * 200_000 }), 1))
  // USDA has an income ceiling, so a raise really can close that door. Everyone else only gains.
  it('income', () => {
    // USDA loans, and a lower tax for first-time buyers, are only for people below an income. Past it a price can really fall.
    fc.assert(fc.property(scenarioArb, placeArb, between(0, 1), (any, somewhere, d) => {
      const s = { ...any, usdaArea: false }
      const place = { ...somewhere, closing: { ...somewhere.closing, firstTime: undefined } }
      expect(price({ ...s, annualIncome: s.annualIncome * (1 + d) }, place)).toBeGreaterThanOrEqual(price(s, place) - 1)
    }), runs(1_500))
  })
  it('credit score', () => never((s, d) => ({ ...s, creditScore: Math.min(850, s.creditScore + Math.round(d * 200)) }), 1))
  it('a looser debt limit', () => never((s, d) => ({ ...s, debtLimitPercent: s.debtLimitPercent + d * 10 }), 1))
  it('more debt', () => never((s, d) => ({ ...s, monthlyDebts: s.monthlyDebts + d * 1_500 }), -1))
  it('higher HOA dues', () => never((s, d) => ({ ...s, hoaPerMonth: s.hoaPerMonth + d * 500 }), -1))
  it('longer reserves', () => never((s, d) => ({ ...s, reserveMonths: s.reserveMonths + Math.round(d * 12) }), -1))
  it('higher market rates', () => {
    fc.assert(fc.property(scenarioArb, placeArb, between(0, 0.04), (s, place, d) => {
      expect(price(s, place, shiftMarket(RATES, d))).toBeLessThanOrEqual(price(s, place) + 1)
    }), runs(1_500))
  })
})

describe('chosen down payments', () => {
  it('are used exactly, and still pass the lender', () => {
    const down = fc.oneof(
      between(1, 100).map((value) => ({ kind: 'percent' as const, value })),
      fc.integer({ min: 1_000, max: 400_000 }).map((value) => ({ kind: 'dollars' as const, value })),
    )
    fc.assert(fc.property(scenarioArb, placeArb, down, (s, place, d) => {
      const free = evaluate({ ...s, down: { kind: 'best' } }, place, RATES)
      const fixed = evaluate({ ...s, down: d }, place, RATES)
      for (const [i, o] of fixed.offers.entries()) {
        expect(o.price).toBeLessThanOrEqual(free.offers[i].price + 1)
        if (!o.position) continue
        // Someone paying cash has none to choose.
        const want = o.program === 'cash' ? o.price : d.kind === 'dollars' ? d.value : (o.price * d.value) / 100
        expect(Math.abs(o.position.down - want)).toBeLessThan(0.02)
        // Whole-dollar rounding can leave LTV a hair over a step, where a real lender rounds it back.
        const why = apply(o.program, s, place, RATES[s.termYears] * 100, o.position.price, o.position.down + 0.01).why
        expect(why.filter((w) => w !== 'cash')).toEqual([])
      }
    }), runs(2_000))
  })
  it('say nothing about a purchase in cash', () => {
    // "All cash $100,000", for someone with $600,000 who had typed $100,000 down.
    const s = buyer({ annualIncome: 60_000, monthlyDebts: 0, cash: 600_000 })
    const inCash = (who: Scenario, place = PLACE) => evaluate(who, place, RATES).offers.find((o) => o.program === 'cash')!.price
    expect(inCash({ ...s, down: { kind: 'dollars', value: 100_000 } })).toBeGreaterThan(550_000)
    fc.assert(fc.property(scenarioArb, placeArb, typedDown, (any, place, down) => {
      expect(inCash({ ...any, down }, place)).toBe(inCash({ ...any, down: { kind: 'best' } }, place))
    }), runs(300))
  })
})

describe('one home', () => {
  it('says what it would take, and that is enough', () => {
    fc.assert(fc.property(scenarioArb, placeArb, between(0.7, 1.5), (s, place, u) => {
      // A home that costs less than the dollars someone wants to put down is a cash purchase, not a price they could reach with them.
      const target = Math.round(Math.max(80_000, price(s, place) * u, s.down.kind === 'dollars' ? s.down.value : 0))
      // A home check gives typed dollars the lender's allowance: 0.01% of LTV, which at 3% down is a third of a percent of the price.
      const nearly = (s.down.kind === 'dollars' ? target * 0.9965 : target) - 1
      for (const o of evaluateHome(s, place, RATES, target).offers) {
        const reaches = (change: Partial<Scenario>) =>
          evaluate({ ...s, ...change, program: o.program }, place, RATES).best?.price ?? 0
        if (o.needs.cash !== null) expect(reaches({ cash: o.needs.cash + 1 })).toBeGreaterThanOrEqual(nearly)
        if (o.needs.annualIncome !== null) {
          const income = o.needs.annualIncome + 12
          expect(reaches({ annualIncome: o.program === 'usda' ? Math.min(income, 162_100) : income })).toBeGreaterThanOrEqual(nearly)
        }
        if (o.needs.monthlyDebts !== null && Number.isFinite(o.needs.monthlyDebts)) {
          expect(reaches({ monthlyDebts: Math.max(0, o.needs.monthlyDebts - 1) })).toBeGreaterThanOrEqual(nearly)
        }
      }
    }), runs(700))
  })
  it('answers for a down payment the buyer has already chosen', () => {
    const s = buyer({ cash: 90_000, down: { kind: 'percent', value: 10 } })
    const { best } = evaluateHome(s, PLACE, RATES, 380_000)
    expect(best!.position!.down).toBeCloseTo(38_000, 6)
    const richer = { ...s, annualIncome: best!.needs.annualIncome! + 1 }
    expect(evaluateHome(richer, PLACE, RATES, 380_000).best!.affordable).toBe(true)
    expect(evaluateHome({ ...s, annualIncome: best!.needs.annualIncome! - 600 }, PLACE, RATES, 380_000).best!.affordable).toBe(false)
  })
})

describe('program rules', () => {
  const find = (s: Scenario, id: string) => evaluate(s, PLACE, RATES).offers.find((o) => o.program === id)!
  it('closes programs with a reason', () => {
    expect(find(buyer({ creditScore: 599 }), 'conventional').unavailable).toMatch(/600/)
    expect(find(buyer({ creditScore: 600 }), 'conventional').unavailable).toBeNull()
    expect(find(buyer({ creditScore: 490 }), 'fha').unavailable).toMatch(/500/)
    expect(find(buyer(), 'va').unavailable).toMatch(/veterans/i)
    expect(find(buyer({ usdaArea: true, termYears: 15 }), 'usda').unavailable).toMatch(/30 years/)
  })
  it('lets first-time buyers put 3% down, and everyone else 5%', () => {
    const tight = { cash: 26_000, reserveMonths: 0, annualIncome: 200_000 }
    expect(find(buyer(tight), 'conventional').solution.ltv).toBeCloseTo(0.95, 9)
    expect(find(buyer({ ...tight, firstTimeBuyer: true }), 'conventional').solution.ltv).toBeCloseTo(0.97, 9)
  })
  it('uses a rate quote as given, for every loan type', () => {
    for (const o of evaluate(buyer({ ratePercent: 6.1, va: 'first' }), PLACE, RATES).offers) {
      if (o.position && o.program !== 'cash') expect(o.position.annualRate).toBeCloseTo(0.061, 12)
    }
  })
  it('moves to a jumbo loan only when the conforming limit gets in the way', () => {
    const rich = buyer({ annualIncome: 900_000, cash: 1_200_000, creditScore: 800 })
    const best = evaluate(rich, PLACE, RATES).best!
    expect(best.program).toBe('jumbo')
    expect(best.position!.loan).toBeGreaterThan(855_400)
    expect(evaluate(buyer(), PLACE, RATES).best!.program).not.toBe('jumbo')
  })
  it('lists an all-cash purchase as an alternative, never as the headline', () => {
    const s = buyer({ annualIncome: 0, monthlyDebts: 0, cash: 500_000 })
    const a = evaluate(s, PLACE, RATES)
    expect(a.best).toBeNull()
    expect(a.offers.find((o) => o.program === 'cash')!.price).toBeGreaterThan(440_000)
    expect(explain(s, PLACE, RATES, a).detail).toMatch(/all-cash/)
    expect(evaluate({ ...s, program: 'cash' }, PLACE, RATES).best!.program).toBe('cash')
    // One more dollar of debt must never make the headline jump up.
    const edge = (monthlyDebts: number) => evaluate(buyer({ annualIncome: 48_000, cash: 900_000, monthlyDebts }), PLACE, RATES).best?.price ?? 0
    for (let d = 1_200; d < 1_500; d += 10) expect(edge(d + 10)).toBeLessThanOrEqual(edge(d))
  })
})

describe('levers and explanations', () => {
  it('tell a cash-limited buyer that a raise adds nothing', () => {
    const s = buyer({ cash: 25_000, reserveMonths: 2 })
    const levers = rankLevers(s, PLACE, RATES)
    const by = (id: string) => levers.find((l) => l.id === id)!
    expect(by('income').gain).toBe(0)
    expect(by('debts').gain).toBe(0)
    // $10,000 more takes them from $315,649 to $353,232. The stand-in loan officer says yes to both, and no to $2 more.
    expect(by('cash').gain).toBeCloseTo(353_232 - 315_649, 0)
    const e = explain(s, PLACE, RATES, evaluate(s, PLACE, RATES))
    expect(e.decidedBy).toBe('cash')
    expect(e.detail).toMatch(/the next \$1,000 of income adds nothing/)
  })
  it('tell an income-limited buyer the opposite', () => {
    const s = buyer({ cash: 90_000, reserveMonths: 2 })
    const levers = rankLevers(s, PLACE, RATES)
    expect(levers.find((l) => l.id === 'income')!.gain).toBeGreaterThan(levers.find((l) => l.id === 'cash')!.gain)
    expect(explain(s, PLACE, RATES, evaluate(s, PLACE, RATES)).decidedBy).toBe('income')
  })
  it('say when a raise only helps a larger household', () => {
    const rural = buyer({ annualIncome: 118_000, cash: 30_000, monthlyDebts: 1_000, reserveMonths: 2, usdaArea: true })
    const raise = (change: Partial<Scenario>) => rankLevers({ ...rural, ...change }, REAL.travis, RATES).find((l) => l.id === 'income')!
    expect(raise({}).gain).toBeGreaterThan(30_000)
    expect(raise({}).because).toBe('In most counties, USDA loans at that income are only for households of five or more.')
    // Not under the lower limit, without that loan, or for someone who is past it already: then the answer itself says so.
    expect([{ annualIncome: 112_000 }, { usdaArea: false }, { annualIncome: 124_000 }].map((change) => raise(change).because)).toEqual([undefined, undefined, undefined])
  })
  it('name the loan limit when that is what stops the buyer', () => {
    // A 660 score rules out jumbo loans, so a high earner runs into the conforming limit.
    const s = buyer({ annualIncome: 400_000, cash: 250_000, creditScore: 660 })
    const a = evaluate(s, PLACE, RATES)
    expect(a.best!.solution.loan).toBeCloseTo(855_400, 2)
    expect(a.decidedBy).toBe('loanLimit')
    expect(explain(s, PLACE, RATES, a).detail).toMatch(/\$855,400/)
  })
  it('count from the numbers a buyer has by then, not from the ones the list was made for', () => {
    // Whoever typed $75,000 and clicked "Save $10,000 more" at once went back to the $60,000 from before, plus ten.
    const levers = rankLevers(buyer(), REAL.travis, RATES)
    const change = (id: string, now: Partial<Scenario>) => levers.find((l) => l.id === id)!.change(buyer(now))
    expect(change('income', { annualIncome: 95_000, cash: 75_000 })).toEqual({ annualIncome: 105_000 })
    expect(change('cash', { annualIncome: 95_000, cash: 75_000 })).toEqual({ cash: 85_000 })
    expect(levers.find((l) => l.id === 'debts')!.label).toBe('Clear $300 a month of debt')
    expect([700, 300, 120].map((monthlyDebts) => change('debts', { monthlyDebts }))).toEqual([{ monthlyDebts: 400 }, { monthlyDebts: 0 }, { monthlyDebts: 0 }])
    expect([null, 6.125, 0.25].map((ratePercent) => change('rate', { ratePercent }))).toEqual([{ ratePercent: 6.7 }, { ratePercent: 5.625 }, { ratePercent: 0 }])
  })
  it('test the rate lever at exactly half a point', () => {
    const s = buyer({ cash: 90_000, reserveMonths: 2 })
    const gain = price(s, PLACE, shiftMarket(RATES, -0.005)) - price(s)
    expect(gain).toBeGreaterThan(5_000)
    expect(rankLevers(s, PLACE, RATES).find((l) => l.id === 'rate')!.gain).toBe(gain)
  })
  it('say what the next $1,000 is really worth, for income and for cash', () => {
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      const a = evaluate(s, place, RATES)
      fc.pre(a.best !== null)
      const { income, cash } = explain(s, place, RATES, a).perThousand
      const gain = (change: Partial<Scenario>) => price({ ...s, ...change }, place) - a.best!.price
      expect(Math.abs(income - gain({ annualIncome: s.annualIncome + 1_000 }))).toBeLessThanOrEqual(1)
      expect(Math.abs(cash - gain({ cash: s.cash + 1_000 }))).toBeLessThanOrEqual(1)
    }), runs(300))
  })
  it('never report a gain the engine would not give', () => {
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      const now = price(s, place)
      const levers = rankLevers(s, place, RATES)
      for (const l of levers) if (l.id !== 'rate') expect(price({ ...s, ...l.change(s) }, place) - now).toBe(l.gain)
      for (const l of levers) if (l.gain < 0) expect(l.because, l.label).toBeTruthy()
      expect([...levers].sort((a, b) => b.gain - a.gain).map((l) => l.gain)).toEqual(levers.map((l) => l.gain))
    }), runs(300))
  })
  it('always have something to say, with no broken numbers', () => {
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      const e = explain(s, place, RATES, evaluate(s, place, RATES))
      expect(e.title.length).toBeGreaterThan(5)
      expect(e.title + e.detail).not.toMatch(/NaN|Infinity|undefined|null/)
    }), runs(1_000))
  })
})

describe('buying power through time', () => {
  it("lands on today's answer when the month's rate is today's rate", () => {
    const s = buyer()
    const [low, now, high] = buyingPowerHistory(s, PLACE, RATES, { start: '2020-11', percent: [2.7, 7.2, 18] })
    expect(now).toMatchObject({ month: '2020-12' })
    expect(now.price).toBeCloseTo(maxPrice(s, PLACE, buildPrograms(borrowerOf(s), RATES)).solution.price, 6)
    expect(low.price).toBeGreaterThan(now.price)
    expect(high.price).toBeLessThan(now.price)
  })
})
