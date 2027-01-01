import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { evaluate, evaluateHome } from '@/engine/scenario'
import { apply, approval, PROGRAMS } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, placeArb, RATES, scenarioArb } from './helpers/people'
import { runs } from './helpers/specs'

/** The engine against an independent loan officer, over every program, place and kind of buyer. */
describe('whole-engine exactness', () => {
  it('every price it offers would be approved by the lender, at the payment and cash it quotes', () => {
    const count = { whole: 0, cents: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      for (const o of evaluate(s, place, RATES).offers) {
        if (!o.position) continue
        // It picks whole dollars where it can, and the lender takes those the way it takes any typed amount.
        const whole = Number.isInteger(o.position.down)
        const d = apply(o.program, s, place, RATES[s.termYears] * 100, o.position.price, o.position.down, undefined, whole)
        if (o.position.loan > 0) count[whole ? 'whole' : 'cents']++
        expect(d.why, o.program).toEqual([])
        expect(d.housing).toBeCloseTo(o.position.monthly.total, 2)
        expect(Math.abs(d.cashNeeded - o.position.cash.total)).toBeLessThan(0.05)
        if (o.position.loan > 0) expect(d.rate / 100).toBeCloseTo(o.position.annualRate, 8)
        else expect(o.position.annualRate).toBe(0)
      }
    }), {
      ...runs(2_000),
      // The payment is over the limit by $0.0050006 here, as close to half a cent as it gets.
      examples: [[
        buyer({ annualIncome: 33_565.62, monthlyDebts: 0, cash: 235_921.7, creditScore: 630, va: 'exempt', usdaArea: true, homeType: 'condo', debtLimitPercent: 50, reserveMonths: 2, ratePercent: 10.348, propertyTaxPercent: 2.717, insurancePerYear: 2_211, closingPercent: 3.975, pointsPercent: 3.926, hoaPerMonth: 515.682 }),
        {
          id: 'test', name: 'Test County', state: 'TX', tax: [{ rate: 0.00584424, exempt: 0 }], ownerTaxRate: 0.01, insurance: { premium: 1_180.5156, value: 763_675.93 },
          limits: { baseline: 1_283_100, conforming: 1_283_100, fha: 1_283_100 }, closing: { settlement: 4_449.264, settlementRate: 0, transfer: [{ rate: 0.025, exempt: 400_000 }], loan: 1.4e-7, loanStep: { from: 446_698, rate: 0.00125 } },
        },
      ]],
    })
    // At the highest price there is now and then room for less than a dollar, and no whole one in it.
    expect(count.whole).toBeGreaterThan(count.cents * 5)
  })

  it('no program would approve even $2 more, at any down payment', () => {
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      const { offers } = evaluate(s, place, RATES)
      for (const id of PROGRAMS) {
        const o = offers.find((x) => x.program === id)!
        // Below $20,000 there is nothing to buy; keep the check to real homes, and to ones the down payment doesn't pay for outright.
        const price = Math.max(20_000, o.price + 2, s.down.kind === 'dollars' ? s.down.value + 2 : 0)
        expect(approval(id, s, place, RATES[s.termYears] * 100, price), `${id} at ${price}`).toBeNull()
      }
    }), runs(700))
  })

  it('judges a specific home the way the lender does', () => {
    fc.assert(fc.property(scenarioArb, placeArb, between(0.4, 1.4), (s, place, u) => {
      const top = Math.max(0, ...evaluate(s, place, RATES).offers.map((o) => o.price))
      const price = Math.round(Math.max(60_000, top * u))
      for (const o of evaluateHome(s, place, RATES, price).offers) {
        const market = RATES[s.termYears] * 100
        if (o.affordable) {
          // The engine forgives half a cent on each rule, so the lender gets a whole one.
          const d = apply(o.program, s, place, market, price, o.position!.down, 0.01, s.down.kind !== 'best' || Number.isInteger(o.position!.down))
          expect(d.why, o.program).toEqual([])
          // The lender has to price that exact down payment the same way, insurance and all.
          expect(Math.abs(d.housing - o.position!.monthly.total), `${o.program} at ${price}`).toBeLessThan(0.02)
        } else expect(approval(o.program, s, place, market, price), `${o.program} at ${price}`).toBeNull()
      }
    }), runs(700))
  })

  it('stands by its own answer: the highest price passes as a home, in every program', () => {
    let checked = 0
    fc.assert(fc.property(scenarioArb, placeArb, (s, place) => {
      for (const o of evaluate(s, place, RATES).offers) {
        if (o.price < 1_000) continue
        checked++
        // A down payment typed in dollars can turn out to be the whole price. Then there is nothing to borrow, and it is a purchase in cash.
        const whole = s.down.kind === 'dollars' && s.down.value >= o.price
        const same = evaluateHome({ ...s, program: o.program }, place, RATES, o.price).offers.find((h) => h.program === (whole ? 'cash' : o.program))!
        expect(same.affordable, `${o.program} at ${o.price}: ${JSON.stringify(same.checks.filter((c) => !c.ok))}`).toBe(true)
        // And it is the very same purchase, to the cent.
        if (!whole) expect(same.position, `${o.program} at ${o.price}`).toEqual(o.position)
        // Rules are judged to half a cent, so nothing may pass that is out of reach with 2 cents more in cash and
        // 2 cents less to pay each month. (More income would do too, but it can close a USDA loan.)
        const eased = evaluate({ ...s, cash: s.cash + 0.02, hoaPerMonth: s.hoaPerMonth - 0.02 }, place, RATES).offers.find((x) => x.program === o.program)!
        // A typed down payment gets the lender's allowance: 0.01% of LTV, which at 3% down is a third of a percent of the price.
        const more = Math.ceil(Math.max(o.price, eased.price) * (s.down.kind === 'dollars' ? 1.0035 : 1)) + 2
        const above = evaluateHome({ ...s, program: o.program }, place, RATES, more).offers.find((h) => h.program === o.program)!
        expect(above.affordable, `${o.program} at ${more}`).toBe(false)
      }
    }), runs(1500))
    expect(checked).toBeGreaterThan(2_000)
  })
})
