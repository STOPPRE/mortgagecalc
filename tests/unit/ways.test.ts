import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { usd } from '@/engine/format'
import { shiftMarket } from '@/engine/rates'
import { evaluate, evaluateHome, type Scenario } from '@/engine/scenario'
import { loansAtLimits, onlyInCash, onTheseTerms, roundNeeds, waysToReach } from '@/engine/ways'
import { anyApproval, PROGRAMS } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { runs } from './helpers/specs'

const share = between(0.3, 2.5)

/** A home near what this buyer can pay, on either side of the line. */
function homeFor(s: Scenario, place: typeof PLACE, u: number) {
  const reach = evaluate(s, place, RATES).best?.price ?? 0
  return Math.round(Math.max(60_000, (reach || 250_000) * u))
}

/** Makes every change that is offered, one at a time, and sees that the home then fits. */
function tryEach(s: Scenario, place: typeof PLACE, price: number) {
  const answer = evaluateHome(s, place, RATES, price)
  const { ways, notEnough } = waysToReach(s, answer)
  if (answer.best?.affordable) expect(ways).toEqual([])
  for (const w of ways) {
    // Paying cash and another loan take no more than there is. Everything else is a change someone has to make.
    if (w.id === 'payCash') expect([w.by, w.to <= Math.ceil(s.cash)]).toEqual([0, true])
    else if (w.id === 'loan') expect(w.by).toBe(0)
    else expect(w.by).toBeGreaterThan(0)
    const [then, rates] = w.change ? [{ ...s, ...w.change }, RATES] : [s, shiftMarket(RATES, w.to / 100)]
    const { best } = evaluateHome(then, place, rates, price)
    expect(best?.affordable, `${price}: ${w.id} to ${w.to}`).toBe(true)
    if (w.id === 'loan') expect([best!.program, best!.position!.monthly.total]).toEqual([w.loan, w.to])
    expect(notEnough).not.toContain(w.id)
  }
  return ways.map(({ id }) => id)
}

describe('what would put a home within reach', () => {
  it('each change works on its own', () => {
    let loans = 0
    fc.assert(fc.property(scenarioArb, placeArb, share, (s, place, u) => {
      if (tryEach(s, place, homeFor(s, place, u)).includes('loan')) loans++
    }), {
      ...runs(1_500),
      // Only 0% would do, on a loan priced a bit above the market. It used to say "wait for rates to fall 7 points" from 6.84%.
      examples: [[
        buyer({ annualIncome: 317_187.5, monthlyDebts: 0, cash: 252_617.08, creditScore: 725, homeType: 'townhouse', reserveMonths: 1, termYears: 10, propertyTaxPercent: 1.646, insurancePerYear: 3_738, closingPercent: 1.248 }),
        {
          id: 'test', name: 'Test County', state: 'TX', tax: [{ rate: 0.00120609, exempt: 0 }], ownerTaxRate: 0.01, insurance: { premium: 3_322.23, value: 1_186_948.56 },
          limits: { baseline: 855_400, conforming: 1_283_100, fha: 1_283_100 }, closing: { settlement: 1_830.21, settlementRate: 0, transfer: [{ rate: 3.08e-7, exempt: 0 }] },
        },
        1.2396156,
      ]],
    })
    expect(loans).toBeGreaterThan(30)
  })

  it('each change works on its own for a home that costs no more than a car, too', () => {
    // "Have $24,184 saved" was what paying for all of a $20,000 home takes, but with a loan asked for, that much didn't do.
    const veteran = buyer({ annualIncome: 53_617, monthlyDebts: 2_186, cash: 8_297, creditScore: 620, va: 'first', debtLimitPercent: 50, reserveMonths: 0, termYears: 10, program: 'va' })
    expect(tryEach(veteran, PLACE, 20_000)).toEqual(['income', 'cash', 'debts'])
    let savings = 0
    fc.assert(fc.property(scenarioArb, placeArb, between(1_000, 30_000), between(0, 1), between(0, 1), (base, place, price, x, y) => {
      const poor: Scenario = { ...base, annualIncome: base.annualIncome * x, cash: base.cash * y * y * 0.3, down: { kind: 'best' } }
      if (tryEach(poor, place, Math.round(price)).includes('cash')) savings++
    }), runs(2_000))
    expect(savings).toBeGreaterThan(300)
  })

  it('names another kind of loan whenever one works, and the cheapest of those', () => {
    let [named, none] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, share, (s, place, u) => {
      const price = homeFor({ ...s, program: 'best' }, place, u)
      const answer = evaluateHome(s, place, RATES, price)
      const way = waysToReach(s, answer).ways.find((w) => w.id === 'loan')
      // Paying for all of it can cost less a month than any loan. That is not a kind of loan, and has a line of its own.
      const lent = evaluateHome({ ...s, program: 'best' }, place, RATES, price).offers.filter((o) => o.affordable && o.position!.loan > 0)
      if (s.program === 'best' || answer.best?.affordable || !lent.length) {
        none++
        expect(way).toBeUndefined()
      } else {
        named++
        // Within a dollar a month, the one that takes the least cash.
        const least = Math.min(...lent.map((o) => o.position!.monthly.total))
        const pick = lent.filter((o) => o.position!.monthly.total <= least + 1).reduce((a, b) => (b.position!.cash.total < a.position!.cash.total ? b : a))
        expect(way).toMatchObject({ loan: pick.program, to: pick.position!.monthly.total, change: { program: pick.program } })
      }
    }), {
      ...runs(1_000),
      // Savings for all of it, a jumbo loan asked for, and an FHA loan that works.
      examples: [[buyer({ annualIncome: 50_000, cash: 3_000_000, monthlyDebts: 0, creditScore: 522, usdaArea: true, reserveMonths: 0, program: 'jumbo' }), PLACE, 0.82]],
    })
    expect(Math.min(named, none)).toBeGreaterThan(30)
  })

  it('says "only without a loan" only where no loan works, of any kind and with any down payment', () => {
    const MARKET = { 10: 6.84, 15: 6.67, 20: 6.9, 30: 7.2 }
    let [only, else_] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, share, between(0, 1), (base, place, u, x) => {
      // Enough to pay for it, and rarely the income for a loan.
      const s = { ...base, annualIncome: 10_000 + x * 90_000, cash: base.cash + 600_000 }
      const price = Math.min(500_000, homeFor(s, place, u))
      const answer = evaluateHome(s, place, RATES, price)
      if (answer.payCash === null) return
      const open = PROGRAMS.some((id) => id !== 'cash' && anyApproval(id, s, place, MARKET[s.termYears], price, 60) !== null)
      if (onlyInCash(s, answer)) { only++; expect(open).toBe(false) }
      else if (open) else_++
    }), runs(500))
    expect(Math.min(only, else_)).toBeGreaterThan(20)
  })

  it('says what was asked for, where something else might do', () => {
    const terms = (change: Partial<Scenario>, price: number) => { const s = buyer(change); return onTheseTerms(s, evaluateHome(s, PLACE, RATES, price)) }
    expect(terms({}, 700_000)).toBe('')
    expect(terms({ program: 'jumbo' }, 400_000)).toBe(' with a jumbo loan')
    expect(terms({ program: 'cash' }, 400_000)).toBe(' without a loan')
    expect(terms({ down: { kind: 'percent', value: 20 } }, 320_000)).toBe(' with 20% down')
    expect(terms({ program: 'fha', down: { kind: 'dollars', value: 64_000 } }, 320_000)).toBe(' with an FHA loan and $64,000 down')
    // No other down payment would do either, so it isn't what is in the way.
    expect(terms({ down: { kind: 'percent', value: 20 } }, 700_000)).toBe('')
  })

  it('never offers the down payment that was just refused', () => {
    // At the very top price there can be room for cents only. "$1 short", it said, and then named the same amount as a smaller one.
    let refused = 0
    fc.assert(fc.property(scenarioArb, placeArb, (random, place) => {
      const { best } = evaluate({ ...random, down: { kind: 'best' } }, place, RATES)
      if (!best || best.price < 10_000 || Number.isInteger(best.position!.down)) return
      const s: Scenario = { ...random, program: best.program, down: { kind: 'dollars', value: Math.round(best.position!.down) } }
      const answer = evaluateHome(s, place, RATES, best.price)
      if (answer.best?.affordable || answer.otherDown === null) return
      refused++
      const { ways } = waysToReach(s, answer)
      expect(ways.length).toBeGreaterThan(0)
      for (const w of ways) if (w.id === 'lessDown' || w.id === 'moreDown') expect(usd(w.to)).not.toBe(usd(Math.round(best.position!.down)))
    }), runs(2_000))
    expect(refused).toBeGreaterThan(10)
  })

  it('asks for no more than it takes', () => {
    let outright = 0
    fc.assert(fc.property(scenarioArb, share, (s, u) => {
      const price = homeFor(s, PLACE, u)
      const answer = evaluateHome(s, PLACE, RATES, price)
      for (const w of waysToReach(s, answer).ways) {
        if (w.id === 'lessDown' || w.id === 'moreDown' || w.id === 'loan') continue
        const inCash = w.change?.program === 'cash'
        if (inCash) expect(evaluateHome({ ...s, cash: w.to - 5 }, PLACE, RATES, price).payCash, `all cash, for ${w.to}`).toBeNull()
        if (w.id === 'payCash') continue
        // Saving up for all of it is only named where no savings open a loan.
        if (inCash) { outright++; expect(evaluateHome({ ...s, cash: 5e6 }, PLACE, RATES, price).best?.affordable ?? false).toBe(false) }
        // Payments are judged to half a cent a month. At a rate near zero, that is worth a couple of dollars down.
        const almost = { income: { annualIncome: w.to - 2 }, cash: { cash: w.to - 5 }, debts: { monthlyDebts: w.to + 2 }, rate: w.change ? { ratePercent: w.to + 0.02 } : {} }[w.id]
        // For the same reason, a few hundredths of a point change nothing on a loan of a few hundred dollars.
        if (w.id === 'rate' && answer.best!.position!.loan < 5_000) continue
        if (w.id === 'rate' && !w.change) expect(RATES[s.termYears] * 100 + w.to, 'the rate to wait for').toBeGreaterThanOrEqual(2 - 1e-9)
        const rates = w.id === 'rate' && !w.change ? shiftMarket(RATES, (w.to + 0.02) / 100) : RATES
        expect(evaluateHome({ ...s, ...almost }, PLACE, rates, price).best?.affordable ?? false, `${w.id} to ${w.to}`).toBe(false)
      }
    }), {
      ...runs(1_500),
      // Only a market rate of 1.59% would do. Its loan would still have cost over 2%, and that used to pass for a plan.
      examples: [[
        buyer({
          annualIncome: 250_000, monthlyDebts: 3_021.03, cash: 228_221.54, creditScore: 615, firstTimeBuyer: true, va: 'exempt', usdaArea: true, homeType: 'townhouse', debtLimitPercent: 28,
          reserveMonths: 1, propertyTaxPercent: 1.679, insurancePerYear: 11_995, closingPercent: 0.012, floridaResident: true,
        }), 1.2958014,
      ]],
    })
    expect(outright).toBeGreaterThan(30)
  })

  it('says when more of one thing can never be enough', () => {
    // $5,000 can't cover the down payment and closing costs, whatever the income.
    const short = buyer({ cash: 5_000 })
    const { ways, notEnough } = waysToReach(short, evaluateHome(short, PLACE, RATES, 400_000))
    expect(notEnough).toEqual(['income'])
    expect(ways.map((w) => w.id)).toEqual(['cash'])
    // Tax and insurance on this home alone are more than a third of this income, so a loan of any size is too much.
    const small = buyer({ annualIncome: 18_000, monthlyDebts: 0, cash: 90_000 })
    const other = waysToReach(small, evaluateHome(small, PLACE, RATES, 450_000))
    // It said that more savings would never be enough. They are once they pay for all of it.
    expect(other.notEnough).toEqual([])
    expect(other.ways.map((w) => w.id)).toEqual(['income', 'cash'])
    const { to, by, change } = other.ways[1]
    expect(change).toEqual({ cash: to, program: 'cash', down: { kind: 'best' } })
    expect([to - by, to > 450_000, to < 480_000]).toEqual([90_000, true, true])
    const has = (cash: number) => evaluateHome({ ...small, cash }, PLACE, RATES, 450_000).payCash !== null
    expect([has(to), has(to - 1)]).toEqual([true, false])
    // With the down payment left as typed, more savings change nothing. A larger one would take more savings too, so that is a mix.
    const fixed = buyer({ annualIncome: 60_000, cash: 90_000, down: { kind: 'percent', value: 20 } })
    expect(waysToReach(fixed, evaluateHome(fixed, PLACE, RATES, 400_000)).notEnough).toContain('cash')
    // Someone who asks for a loan that is closed to them hears why, not that they should pay cash.
    const civilian = buyer({ program: 'va' })
    expect(waysToReach(civilian, evaluateHome(civilian, PLACE, RATES, 400_000)).ways).toEqual([])
  })

  it('never names an income that closes a USDA loan', () => {
    // Nothing down on a home this dear takes more income than USDA allows, and other loans need cash the buyer lacks.
    const s = buyer({ usdaArea: true, cash: 14_000, reserveMonths: 0 })
    const answer = evaluateHome(s, PLACE, RATES, 700_000)
    expect(answer.offers.find((o) => o.program === 'usda')!.needs.annualIncome).toBeNull()
    expect(waysToReach(s, answer).notEnough).toContain('income')
  })

  it('moves a rate the buyer typed, but only describes the market', () => {
    const market = buyer({ annualIncome: 100_000, cash: 120_000 })
    const price = evaluate(market, PLACE, RATES).best!.price * 1.05
    const free = waysToReach(market, evaluateHome(market, PLACE, RATES, price)).ways.find((w) => w.id === 'rate')!
    expect(free.change).toBeNull()
    expect(free.to).toBeLessThan(0)
    const own = { ...market, ratePercent: 7.2 }
    const typed = waysToReach(own, evaluateHome(own, PLACE, RATES, price)).ways.find((w) => w.id === 'rate')!
    expect(typed.change).toEqual({ ratePercent: typed.to })
    expect(typed.to).toBeLessThan(7.2)
  })

  it('knows the loan behind each amount that would still do: the one at its very limit', () => {
    const seen = { income: 0, cash: 0, debts: 0, ratePoints: 0, another: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, between(0.4, 0.95), fc.boolean(), (who, place, u, own) => {
      const s: Scenario = { ...who, ratePercent: own ? 6.5 : null }
      const price = homeFor(s, place, u)
      const { best, needs } = evaluateHome(s, place, RATES, price)
      if (!best?.affordable) return
      const limits = roundNeeds(needs)
      for (const id of ['income', 'cash', 'debts', 'ratePoints'] as const) {
        const loans = loansAtLimits(s, { [id]: limits[id] }, place, RATES, price)
        if (limits[id] === null) expect(loans).toEqual([])
        if (!loans.length) continue
        const [{ program, position, income }] = loans
        expect([loans.length, position.price, income]).toEqual([1, price, id === 'income' ? limits.income : undefined])
        // The same buyer with that amount, on the terms of this loan, uses up what a lender or they themselves allow.
        const then = { ...s, ...(id === 'income' ? { annualIncome: limits.income! } : id === 'cash' ? { cash: limits.cash! } : id === 'debts' ? { monthlyDebts: limits.debts! } : {}) }
        if (id === 'cash') expect(position.cash.total).toBeLessThan(then.cash + 1)
        else expect(position.backRatio).toBeCloseTo((position.monthly.total + then.monthlyDebts) / (then.annualIncome / 12), 6)
        if (id === 'ratePoints') expect(position.annualRate - evaluateHome({ ...s, program, down: { kind: 'dollars', value: position.down } }, place, RATES, price).best!.position!.annualRate).toBeCloseTo(limits.ratePoints! / 100, 6)
        seen[id]++
        if (program !== best.program) seen.another++
      }
    }), runs(700))
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(20)
  })

  it('never waits for rates that have never been seen', () => {
    // US averages have not been under 2% on record. A home that only works below that needs something else.
    const own = buyer({ annualIncome: 100_000, cash: 120_000, ratePercent: 6.875 })
    const ids = (s: Scenario, rate: number) => {
      const { price } = evaluate({ ...s, ratePercent: rate }, PLACE, RATES).best!
      return waysToReach(s, evaluateHome(s, PLACE, RATES, price)).ways.map((w) => w.id)
    }
    for (const s of [own, { ...own, ratePercent: null }]) {
      expect(ids(s, 0)).toEqual(expect.arrayContaining(['income']))
      expect(ids(s, 0)).not.toContain('rate')
      expect(ids(s, 1.9)).not.toContain('rate')
      expect(ids(s, 3)).toContain('rate')
    }
  })
})
