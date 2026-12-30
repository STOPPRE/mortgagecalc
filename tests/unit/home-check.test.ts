import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  asides, brokenRules, closedTo, enough, evaluate, evaluateHome, fillUnknowns, homeCautions, inPlay, lenderMightApprove, placeOf, parseMoney, roundNeeds, shiftMarket, usd, usualDown, waysToReach, type HomeOffer, type Place, type ProgramId, type Scenario, type Way,
} from '@/engine'
import { getArea } from '@/server/places'
import { apply, approval, PROGRAMS } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const MARKET = { 10: 6.84, 15: 6.67, 20: 6.9, 30: 7.2 }

/** Both of these ask the stand-in loan officer, who shares no code with the engine: is this very purchase approved, and is any other one? */
function lends(s: Scenario, place: Place, price: number, shift = 0): boolean {
  const { best } = evaluateHome(s, place, shiftMarket(RATES, shift / 100), price)
  return apply(best!.program, s, place, MARKET[s.termYears] + shift, price, best!.position!.down).approved
}
const anyLoan = (s: Scenario, place: Place, price: number, shift = 0) =>
  PROGRAMS.some((id) => inPlay(s, id) && approval(id, s, place, MARKET[s.termYears] + shift, price) !== null)

const broken = (o: HomeOffer) => Object.fromEntries(o.checks.filter((c) => !c.ok).map((c) => [c.rule, Math.round(c.over * 100) / 100]))

describe('a home that fits', () => {
  it('never takes less than what is called the least, and that much is enough', () => {
    // The purchase shown took $1 less than "at least $X in cash": its down payment is in whole dollars, and can be some cents under the least.
    let [shown, under, line] = [0, 0, 0]
    const look = (s: Scenario, place: Place, price: number) => {
      const { best, needs } = evaluateHome(s, place, RATES, price)
      if (price < 20_000 || !best?.affordable) return
      shown++
      const least = roundNeeds(needs).cash!
      const takes = enough(best.position!.cash.total)
      const works = (cash: number) => evaluateHome({ ...s, cash }, place, RATES, price).best!.affordable
      if (least < takes) under++
      if (least > takes) {
        // Next to a price line a lender counts it as past the line. That takes some dollars less, but only for someone who has the dollars.
        line++
        expect([least <= Math.ceil(s.cash), works(takes)], `${price}: ${JSON.stringify(s)}`).toEqual([true, false])
      }
      // Some cents less than all they have can be some cents too few.
      if (Number.isInteger(s.cash)) expect(works(least), `${price} with ${least} in cash: ${JSON.stringify(s)}`).toBe(true)
    }
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 1_500_000), fc.boolean(), (random, place, any, cents) => {
      // For savings in cents, "at least" can come out $1 above what the purchase takes.
      const cash = cents ? Math.round(random.cash * 100) / 100 : Math.round(random.cash)
      const s: Scenario = { ...random, cash, down: { kind: 'best' } }
      look(s, place, Math.round(any))
      look(s, place, evaluate(s, place, RATES).best?.price ?? 0)
    }), runs(3_000))
    expect(shown).toBeGreaterThan(1_800)
    expect(under).toBeGreaterThan(200)
    expect(line).toBeLessThan(5)
    look(buyer({ program: 'conventional', annualIncome: 64_498, monthlyDebts: 0, cash: 87_220, reserveMonths: 2 }), REAL.us, 300_000)
    expect(line).toBeGreaterThan(0)
  })
  /** What closing on $300,000 has to cost in percent, typed by the buyer, to end in so many cents. Our own estimate moves with the loan. */
  const endingIn = (cents: number) => ((9_000 + cents / 100) / 300_000) * 100
  it('names an amount that is enough where the payment and the cash both need the last half cent', () => {
    // "At least $86,104 in cash", it said, and then refused every second buyer like this who had just that.
    let less = 0
    for (let annualIncome = 80_000; annualIncome < 80_200; annualIncome++) {
      let cash = 150_000
      for (const time of [1, 2, 3]) {
        const { best, needs } = evaluateHome(buyer({ program: 'conventional', annualIncome, reserveMonths: 0, cash, closingPercent: endingIn(0.2) }), PLACE, RATES, 300_000)
        expect(best!.affordable, `$${annualIncome} a year with $${cash}`).toBe(true)
        const least = roundNeeds(needs).cash!
        if (time > 1 && least < cash) less++
        cash = least
      }
    }
    expect(less).toBeGreaterThan(80)
  })
  it('finds a down payment wherever typing one would do', () => {
    // With closing costs that end in 0.2 cents it said no to every second buyer like this, until they typed an amount that only just does.
    for (const cents of [0, 0.2]) {
      const seen = { fits: 0, doesNot: 0 }
      for (let annualIncome = 80_000; annualIncome < 80_200; annualIncome++) {
        const who = (cash: number) => buyer({ program: 'conventional', annualIncome, reserveMonths: 0, cash, closingPercent: endingIn(cents) })
        const { best, needs } = evaluateHome(who(150_000), PLACE, RATES, 300_000)
        const cash = roundNeeds(needs).cash! - 1
        const typed = evaluateHome({ ...who(cash), down: { kind: 'dollars', value: Math.round(cash - best!.position!.cash.closing) } }, PLACE, RATES, 300_000).best!.affordable
        expect(evaluateHome(who(cash), PLACE, RATES, 300_000).best!.affordable, `$${annualIncome} a year with $${cash}`).toBe(typed)
        seen[typed ? 'fits' : 'doesNot']++
      }
      expect(Math.min(seen.fits, seen.doesNot), JSON.stringify(seen)).toBeGreaterThan(40)
    }
  })
  it('finds the one amount down that works where two limits meet, and names it to whoever typed another', () => {
    // The payment is 0.4 cents over what the income allows, with all the cash there is or with the smallest jumbo loan. It said
    // "not yet", or that no other down payment would do.
    const cases = [
      ...Array.from({ length: 60 }, (_, i) => ({ program: 'conventional' as const, place: REAL.us, price: 200_000 + i * 3_000, down: 24_000 + i * 700, more: 0 })),
      ...Array.from({ length: 20 }, (_, i) => ({ program: 'jumbo' as const, place: REAL.sarasota, price: 1_300_000 + i * 7_000, down: 1_300_000 + i * 7_000 - 855_400, more: 200_000 })),
    ]
    for (const { program, place, price, down, more } of cases) {
      const s = buyer({ program, monthlyDebts: 450, creditScore: 760, reserveMonths: 0, closingPercent: 3, cash: down + price * 0.03 + more })
      const at = (change: Partial<Scenario>) => evaluateHome({ ...s, ...change }, place, RATES, price)
      const { monthly } = at({ annualIncome: 1e7, down: { kind: 'dollars', value: down } }).best!.position!
      const annualIncome = ((monthly.total + s.monthlyDebts - 0.004) * 12) / (s.debtLimitPercent / 100)
      expect(at({ annualIncome }).best, `${program}, $${price}`).toMatchObject({ affordable: true, position: { down } })
      for (const value of [4, 95]) expect(at({ annualIncome, down: { kind: 'percent', value } }), `${program}, $${price}, ${value}% down`).toMatchObject({ otherDown: down, otherLoan: program })
    }
  })
  it('shows the smallest jumbo loan to someone who could pay for all of it, not a loan of nothing', () => {
    // That was only paying cash, for the price of a loan, and the reason it doesn't work was missing.
    const s = buyer({ program: 'jumbo', annualIncome: 160_618, monthlyDebts: 2_554, cash: 2_951_147, creditScore: 769, debtLimitPercent: 50, reserveMonths: 12, termYears: 10, hoaPerMonth: 148 })
    const { best } = evaluateHome(s, REAL.travis, RATES, 1_851_880)
    expect(best).toMatchObject({ program: 'jumbo', affordable: false, position: { down: 1_851_880 - 855_400, loan: 855_400 } })
    expect(best!.checks.filter((c) => !c.ok).map((c) => c.rule)).toEqual(['backRatio'])
    // A dollar less than all of it left a loan of $2 there, which was the only reason it named.
    const all = best!.position!.cash.total + 855_400
    for (const cash of [all + 10_000, all, all - 1, all - 300_000]) {
      const row = evaluateHome({ ...s, cash }, REAL.travis, RATES, 1_851_880).best!
      expect(row, `$${cash}`).toMatchObject({ program: 'jumbo', position: { loan: 855_400 } })
      expect(row.checks.filter((c) => !c.ok).map((c) => c.rule), `$${cash}`).toEqual(['backRatio'])
    }
  })
  it('names the loan that works with another down payment, also when that is not the one in use', () => {
    // 40% down is a conventional loan here, and more cash than there is. With less down it is an FHA loan, which condos need an approved building for.
    const s = buyer({ annualIncome: 171_000, monthlyDebts: 700, cash: 52_000, creditScore: 600, homeType: 'condo', down: { kind: 'percent', value: 40 } })
    const answer = evaluateHome(s, REAL.cook, RATES, 280_000)
    expect([answer.best!.program, answer.otherLoan]).toEqual(['conventional', 'fha'])
    expect(waysToReach(s, answer).ways[0]).toMatchObject({ id: 'lessDown', loan: 'fha', to: answer.otherDown })
    // Income that covers the taxes, insurance and dues to the cent, and not one dollar of a loan. All of the price is not a down payment: that is paying cash.
    const owner = buyer({ annualIncome: 1e7, cash: 400_000, hoaPerMonth: 200, program: 'conventional', down: { kind: 'percent', value: 100 } })
    const { monthly } = evaluateHome(owner, REAL.us, RATES, 300_000).best!.position!
    const exact = { ...owner, annualIncome: ((monthly.total + owner.monthlyDebts) * 12) / 0.36, down: { kind: 'percent' as const, value: 20 } }
    const whole = evaluateHome(exact, REAL.us, RATES, 300_000)
    expect(whole).toMatchObject({ otherDown: null, otherLoan: null })
    expect(waysToReach(exact, whole).ways.map((w) => w.id)).toEqual(['payCash', 'income'])
    // Two dollars a month more, and there is a loan, of $298.
    const near = evaluateHome({ ...exact, annualIncome: exact.annualIncome + (2 * 12) / 0.36 }, REAL.us, RATES, 300_000)
    expect(near).toMatchObject({ otherDown: 299_702, otherLoan: 'conventional' })
  })
  it('is as strict as the highest price where that sits on a price line', () => {
    // Someone who types a down payment gets the last hundredth of a percent for free, as from a lender. An answer of ours doesn't lean on that.
    let edge = 0
    for (let cash = 30_000; cash <= 200_000; cash += 100) for (const reserveMonths of [0, 6]) {
      const s = buyer({ program: 'conventional', cash, reserveMonths })
      const { solution, price } = evaluate(s, REAL.us, RATES).best!
      if (![0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.6].some((line) => Math.abs(solution.ltv - line) < 2e-6)) continue
      edge++
      // A dollar more can still do, by half a cent.
      expect([0, 2, 5, 20, 60].map((more) => evaluateHome(s, REAL.us, RATES, price + more).best!.affordable), `$${cash}, up to $${price}`).toEqual([true, false, false, false, false])
    }
    expect(edge).toBeGreaterThan(200)
  })
  it('never says that it takes a dollar more than someone has, for less than a cent', () => {
    // Half a cent over passes. From 0.45 cents it read "$309,001", next to a home that fits with $309,000.
    const read = (cents: number) => {
      const { affordable, position } = evaluateHome(buyer({ program: 'cash', annualIncome: 0, monthlyDebts: 0, reserveMonths: 0, cash: 309_000, closingPercent: endingIn(cents) }), PLACE, RATES, 300_000).best!
      return [affordable, enough(position!.cash.total)]
    }
    for (const cents of [0, 0.2, 0.44, 0.46, 0.48, 0.499, 0.5]) expect(read(cents), `${cents} cents`).toEqual([true, 309_000])
    for (const cents of [0.501, 0.6, 20]) expect(read(cents), `${cents} cents`).toEqual([false, 309_001])
  })
  it('asks for no more than the price and what comes with it from someone who needs no loan', () => {
    // Up to $2 over the highest price it still fits, by half a cent. "At least $500,000 in cash", it said then: all they had.
    const rich = buyer({ annualIncome: 20_000, monthlyDebts: 0, cash: 500_000 })
    const top = evaluate(rich, REAL.travis, RATES).best!.price
    const seen = { over: 0, at: 0 }
    const look = (s: Scenario, place: Place, highest: number, over: number) => {
      const { best, needs } = evaluateHome(s, place, RATES, highest + over)
      if (!best?.affordable || best.position!.loan > 0) return
      seen[over ? 'over' : 'at']++
      const { cash, ratePoints } = roundNeeds(needs)
      expect(cash, `${highest} + ${over}: ${JSON.stringify(s)}`).toBeLessThanOrEqual(enough(best.position!.cash.total))
      // Any rate will do.
      expect(ratePoints).toBeNull()
      expect(evaluateHome({ ...s, cash: cash! }, place, RATES, highest + over).best!.affordable, `${highest + over} with ${cash}`).toBe(true)
    }
    for (const over of [0, 1, 2]) look(rich, REAL.travis, top, over)
    expect(seen).toEqual({ over: 2, at: 1 })
    // One in a thousand has a loan next to it that works to the letter and takes more: $469,420, for a purchase that takes $464,105.
    look({
      annualIncome: 60_001, monthlyDebts: 410, cash: 2_999_974, creditScore: 731, firstTimeBuyer: false, va: 'none', usdaArea: true, homeType: 'condo', debtLimitPercent: 28, reserveMonths: 3, termYears: 30,
      program: 'best', down: { kind: 'best' }, ratePercent: 7.161, propertyTaxPercent: 1.776, insurancePerYear: null, closingPercent: null, pointsPercent: 1.571, hoaPerMonth: 214.4475, floridaResident: true,
    }, REAL.us, 455_308, 1)
    expect(seen.over).toBe(3)
    fc.assert(fc.property(scenarioArb, placeArb, between(200_000, 3_000_000), (random, place, cash) => {
      const s: Scenario = { ...random, cash: Math.round(cash), annualIncome: Math.round(random.annualIncome / 4), down: { kind: 'best' } }
      const highest = evaluate(s, place, RATES).best?.price ?? 0
      if (highest >= 20_000) for (const over of [0, 1, 2]) look(s, place, highest, over)
    }), runs(1_000))
    expect(Math.min(seen.over, seen.at), JSON.stringify(seen)).toBeGreaterThan(150)
  })
  it('names an amount of cash that is enough when it is all there is, also right at a price line', () => {
    // 39.99% down counts as 40%, and that loan's lower payment takes $45 less in reserves. "At least $272,383", it said, and then refused who had that.
    let fits = 0
    const places = fc.constantFrom(REAL.us, REAL.travis, REAL.cook, REAL.pima)
    fc.assert(fc.property(places, fc.integer({ min: 100, max: 850 }), fc.constantFrom(0.9, 0.85, 0.8, 0.75, 0.7, 0.6), between(0.5, 1.5), fc.constantFrom(640, 700, 760), fc.integer({ min: 2, max: 12 }), (place, thousands, line, part, creditScore, reserveMonths) => {
      const price = thousands * 1_000
      const rich = buyer({ program: 'conventional', annualIncome: 1e7, monthlyDebts: 0, creditScore, reserveMonths, cash: price })
      // They earn what the payment takes with a down payment inside the last hundredth of a percent before the line.
      const { monthly, loan } = evaluateHome({ ...rich, down: { kind: 'dollars', value: price * (1 - line - 1.5e-4) } }, place, RATES, price).best!.position!
      const pay = monthly.total - (monthly.principalAndInterest + monthly.mortgageInsurance) / loan * price * part * 1e-4
      let s: Scenario = { ...rich, annualIncome: Math.round(pay * 12 / 0.36), cash: Math.round(price * 0.6) }
      for (const step of ['at first', 'with that much', 'and again']) {
        const { best, needs } = evaluateHome(s, place, RATES, price)
        expect(best!.affordable, `${step}: ${price} with ${s.cash} for ${s.annualIncome} a year, ${creditScore}, ${reserveMonths} months`).toBe(true)
        if (step === 'at first') { fits++; expect(roundNeeds(needs).cash).toBeLessThanOrEqual(enough(best!.position!.cash.total)) }
        s = { ...s, cash: roundNeeds(needs).cash! }
      }
    }), runs(600))
    expect(fits).toBe(600)
  })
  it('never takes more than the buyer has, at the very top either', () => {
    // A dollar over the highest price can still pass, because every rule lets half a cent go. It then said that no cash is enough, or named a higher income.
    let fits = 0
    fc.assert(fc.property(scenarioArb, placeArb, fc.constantFrom(0, 1), (random, place, over) => {
      const s: Scenario = { ...random, annualIncome: Math.round(random.annualIncome), cash: Math.round(random.cash) }
      const { best, needs } = evaluateHome(s, place, RATES, (evaluate(s, place, RATES).best?.price ?? 0) + over)
      if (!best?.affordable) return
      if (over) fits++
      expect(needs.annualIncome, JSON.stringify(s)).toBeLessThanOrEqual(s.annualIncome)
      expect(roundNeeds(needs).cash, JSON.stringify(s)).toBeLessThanOrEqual(s.cash)
      expect(needs.monthlyDebts, JSON.stringify(s)).toBeGreaterThanOrEqual(s.monthlyDebts)
      expect(needs.rateShift, JSON.stringify(s)).toBeGreaterThanOrEqual(0)
    }), runs(3_000))
    expect(fits).toBeGreaterThan(20)
  })
})

describe('one purchase', () => {
  it('costs the same in the headline and in the home check, whoever chose the down payment', () => {
    const both = (s: Scenario) => {
      const { best } = evaluate(s, REAL.travis, RATES)
      expect(best!.position).toEqual(evaluateHome(s, REAL.travis, RATES, best!.price).best!.position)
      return best!
    }
    // $95,000 of $950,400 is 9.996%, which lenders read as 10%. The headline charged for less than that, over $50 a month too much.
    const typed = both(buyer({ annualIncome: 400_000, cash: 250_000, down: { kind: 'dollars', value: 95_000 } }))
    expect(typed).toMatchObject({ program: 'conventional', price: 950_400, position: { down: 95_000, loan: 855_400 } })
    const rounder = evaluateHome(buyer({ annualIncome: 400_000, cash: 250_000, down: { kind: 'percent', value: 10 } }), REAL.travis, RATES, 950_000).best!
    expect(typed.position!.annualRate).toBe(rounder.position!.annualRate)
    // The headline borrowed $1,007 here. That costs more at closing than it brings.
    const small = both(buyer({ annualIncome: 6_000, monthlyDebts: 0, cash: 20_000, reserveMonths: 0 }))
    expect(small).toMatchObject({ program: 'conventional', price: 15_060, position: { loan: 0 } })
    expect(small.solution.loan).toBeGreaterThan(1_000)
  })

  it('counts on the lender’s rounding only where nothing else works', () => {
    // Lenders read 19.995% down as 20%, with a better rate. Someone may type that, but what we pick for savings that end there stays short of it.
    const s = buyer({ program: 'conventional', annualIncome: 200_000, monthlyDebts: 0, reserveMonths: 0, cash: 200_000 })
    const at = (value: number) => evaluateHome({ ...s, down: { kind: 'dollars', value } }, PLACE, RATES, 300_000).best!.position!
    expect([59_970, 59_971, 60_000].map((down) => at(down).annualRate === at(60_000).annualRate)).toEqual([false, true, true])
    const { best } = evaluateHome({ ...s, cash: at(59_985).cash.toClose }, PLACE, RATES, 300_000)
    expect(best).toMatchObject({ affordable: true, position: { down: 59_970, annualRate: at(59_970).annualRate } })
  })

  it('costs the same for whoever types the down payment we picked', () => {
    // Lenders cut the loan's share of the price off after two decimals: 75.008% is 75%, with a better rate. Where the most this county
    // lends left no other down payment, the page asked $74 a month more for its own pick than for the very same amount typed in.
    const lines = [0.95, 0.9, 0.85, 0.8, 0.75]
    let [onLine, cents] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, fc.constantFrom(...lines), between(0, 120), between(1, 2.2), (random, place, line, over, more) => {
      const s: Scenario = { ...random, program: 'conventional', down: { kind: 'best' }, annualIncome: random.annualIncome * more }
      for (const price of [Math.round(place.limits.conforming / line + over), evaluate(s, place, RATES).best?.price ?? 0]) {
        const best = price > 20_000 ? evaluateHome(s, place, RATES, price).best : null
        if (!best?.affordable) continue
        const { down, ltv } = best.position!
        const typed = evaluateHome({ ...s, down: { kind: 'dollars', value: down } }, place, RATES, price).best!
        expect(typed.affordable, `${price} with ${down} down: ${JSON.stringify(s)}`).toBe(true)
        expect(typed.position!.monthly.total, `${price} with ${down} down: ${JSON.stringify(s)}`).toBeCloseTo(best.position!.monthly.total, 2)
        if (lines.some((l) => ltv > l + 1e-6 && ltv < l + 1e-4)) onLine++
        if (!Number.isInteger(down)) cents++
      }
    }), runs(5_000))
    expect(onLine).toBeGreaterThan(100)
    expect(cents).toBeGreaterThan(10)
  })
  it('costs the same with just the cash the home asks for', () => {
    // Then it can be the only purchase there is, less than a dollar past one of those lines. Typed in, it was up to $322 a month cheaper.
    for (const [price, line] of [[950_442, 0.9], [1_006_351, 0.85], [1_069_248, 0.8], [1_140_531, 0.75]]) {
      const asked = buyer({ annualIncome: 600_000, cash: 20_000, monthlyDebts: 0, creditScore: 640, reserveMonths: 0, program: 'conventional' })
      const s = { ...asked, cash: roundNeeds(evaluateHome(asked, REAL.us, RATES, price).needs).cash! }
      const { position } = evaluateHome(s, REAL.us, RATES, price).best!
      expect(position!.ltv).toBeGreaterThan(line)
      expect(position!.ltv).toBeLessThan(line + 1e-4)
      expect(Number.isInteger(position!.down)).toBe(true)
      expect(evaluateHome({ ...s, down: { kind: 'dollars', value: position!.down } }, REAL.us, RATES, price).best!.position).toEqual(position)
    }
  })
  it('is judged the same with the same dollars typed in, also when the home is out of reach', () => {
    // "$12 a month over 36%", it said beside $175,061 down, and "Yes, it fits" to whoever typed that.
    const names = (o: HomeOffer) => o.checks.filter((c) => !c.ok).map((c) => c.rule)
    const seen = { whole: 0, cents: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, between(1, 1.5), fc.constantFrom(0.95, 0.9, 0.85, 0.8, 0.75), between(0, 120), (random, place, up, line, over) => {
      const s: Scenario = { ...random, down: { kind: 'best' }, annualIncome: Math.round(random.annualIncome), cash: Math.round(random.cash) }
      for (const price of [Math.round((evaluate(s, place, RATES).best?.price ?? 0) * up), Math.round(place.limits.conforming / line + over)]) {
        const best = price > 20_000 ? evaluateHome(s, place, RATES, price).best : null
        if (!best || best.affordable || !best.position!.loan) continue
        const { down } = best.position!
        const typed = evaluateHome({ ...s, program: best.program, down: { kind: 'dollars', value: Math.round(down) } }, place, RATES, price).best!
        if (Number.isInteger(down)) { seen.whole++; expect(typed.position, `${price} with ${down} down: ${JSON.stringify(s)}`).toEqual(best.position) }
        // The least that a loan takes can have cents, and those can be all that was missing. Rounding them breaks no other rule,
        // unless it takes some cents more than there are.
        else {
          seen.cents++
          const short = typed.position!.cash.total - s.cash
          expect(names(best), `${price} with ${down} down: ${JSON.stringify(s)}`).toEqual(expect.arrayContaining(names(typed).filter((rule) => rule !== 'cash' || short >= 1)))
        }
      }
    }), {
      ...runs(2_000),
      // 5% of this home is $2,698.70, and the savings end 22 cents further on.
      examples: [[
        buyer({
          annualIncome: 56_719, monthlyDebts: 0, cash: 13_937, creditScore: 797, va: 'later', usdaArea: true, homeType: 'condo', debtLimitPercent: 28, reserveMonths: 8, program: 'conventional',
          ratePercent: 6.014, propertyTaxPercent: 2.17, insurancePerYear: 7_172, closingPercent: 0.003, hoaPerMonth: 385.1712,
        }),
        {
          ...PLACE, state: 'TX', tax: [{ rate: 0.004844996, exempt: 25_000 }, { rate: 0.014999901, exempt: 50_000 }], residentTax: undefined, insurance: { premium: 8_999.9664, value: 600_662.37 },
          limits: { baseline: 855_400, conforming: 855_400, fha: 760_000 },
          closing: { settlement: 2_695.047, settlementRate: 0, transfer: [{ rate: 0.005, exempt: 0 }, { rate: 0.0097, exempt: 200_000 }], loan: 0.0009955, loanStep: { from: 500_000, rate: 0.0041542415 } },
        },
        1.2129045, 0.75, 41.3286,
      ], [
        // $48,001 down cost $11,044 a month when we picked it and $11,257 when typed: above 45% of income the insurance costs more, and only one of the two said so.
        buyer({
          annualIncome: 287_424, monthlyDebts: 0, cash: 180_641, creditScore: 660, homeType: 'townhouse', debtLimitPercent: 47, reserveMonths: 12, termYears: 20,
          ratePercent: 9.646, propertyTaxPercent: null, insurancePerYear: null, closingPercent: 0.012, hoaPerMonth: 826.4016,
        }),
        {
          ...PLACE, state: 'TX', tax: [{ rate: 0.01414596, exempt: 0 }], residentTax: undefined, insurance: { premium: 7_026.0504, value: 281_824.36 },
          limits: { baseline: 855_400, conforming: 855_400, fha: 556_010 },
          closing: { settlement: 5_665.938, settlementRate: 0, transfer: [{ rate: 0.018278326, exempt: 0 }], loan: 0.016029228 },
        },
        1.240098, 0.95, 66.17868,
      ]],
    })
    expect(Math.min(seen.whole, seen.cents)).toBeGreaterThan(300)
  })
})

describe('a home that is out of reach', () => {
  it('names an income that does for a down payment in whole dollars', () => {
    // Now and then the lowest one only works with some cents down, and nobody types those.
    let named = 0
    fc.assert(fc.property(scenarioArb, placeArb, between(1, 1.5), (random, place, up) => {
      const s: Scenario = { ...random, down: { kind: 'best' }, annualIncome: Math.round(random.annualIncome), cash: Math.round(random.cash) }
      const price = Math.round((evaluate(s, place, RATES).best?.price ?? 0) * up)
      if (price < 20_000) return
      const { best, needs } = evaluateHome(s, place, RATES, price)
      const { income } = roundNeeds(needs)
      if (best?.affordable || income === null) return
      named++
      const then = evaluateHome({ ...s, annualIncome: income }, place, RATES, price).best!
      expect(then.affordable, `${price} for ${JSON.stringify(s)}`).toBe(true)
      if (then.position!.loan) expect(Number.isInteger(then.position!.down), `${price} for ${JSON.stringify(s)}`).toBe(true)
    }), runs(4_000))
    expect(named).toBeGreaterThan(600)
  })
  it('is paid for outright in a loan\'s place only above $20,000', () => {
    // Savings too small for a loan can still buy a shed. That is no answer to someone who asked about a mortgage, only a way out.
    const look = (price: number, cash: number) => evaluateHome(buyer({ annualIncome: 6_000, monthlyDebts: 0, cash, reserveMonths: 0 }), REAL.travis, RATES, price)
    const shed = look(20_000, 24_900)
    expect(shed.best).toMatchObject({ program: 'conventional', affordable: false, position: { loan: expect.any(Number) } })
    expect(shed.best!.position!.loan).toBeGreaterThan(500)
    expect(shed.payCash).toBeCloseTo(24_084.45, 1)
    expect(look(20_001, 24_900)).toMatchObject({ best: { program: 'conventional', affordable: true, position: { loan: 0 } }, payCash: null })
  })

  type Row = [place: keyof typeof REAL, price: number, who: Partial<Scenario>, closest: ProgramId, short: Record<string, number>, ways: Partial<Record<Way['id'], number>>]
  // The loans named here used to be ones nobody makes at that size, or ones that needed far more than another loan did.
  const rows: Row[] = [
    ['travis', 700_000, { annualIncome: 200_000, cash: 80_000, monthlyDebts: 0 }, 'conventional', { cash: 4_484.4 }, { cash: 84_485, rate: -1.73 }],
    ['travis', 250_000, { annualIncome: 70_000, cash: 20_000, monthlyDebts: 0, creditScore: 680 }, 'fha', { backRatio: 120.8, cash: 11_329.66 }, { cash: 46_079 }],
    ['travis', 250_000, { annualIncome: 70_000, cash: 30_000, monthlyDebts: 0, creditScore: 680 }, 'fha', { backRatio: 120.8, cash: 1_329.66 }, { cash: 46_079, rate: -1.4 }],
    ['travis', 600_000, { annualIncome: 150_000, cash: 90_000, creditScore: 680 }, 'fha', { backRatio: 907.25 }, { income: 180_242, cash: 193_975, rate: -2.47 }],
    ['travis', 425_000, { cash: 60_000, creditScore: 680 }, 'fha', { backRatio: 763.78 }, { income: 135_460, cash: 150_215, rate: -2.93 }],
    ['baltimoreCity', 480_000, { annualIncome: 140_000, cash: 45_000, monthlyDebts: 200, creditScore: 700, firstTimeBuyer: true }, 'fha', { backRatio: 403.59, cash: 17_483.83 }, { cash: 113_875 }],
    ['us', 377_000, { cash: 40_000, creditScore: 680 }, 'fha', { backRatio: 275.86, cash: 1_467.57 }, { cash: 76_272, rate: -1.14 }],
    ['us', 377_000, { cash: 40_000 }, 'conventional', { backRatio: 200.96, cash: 6_380.75 }, { cash: 70_273, rate: -1.14 }],
    ['us', 371_000, { cash: 40_000, creditScore: 680 }, 'fha', { backRatio: 228.9, cash: 908.42 }, { cash: 69_461, rate: -0.95 }],
    ['cook', 650_000, { annualIncome: 180_000, cash: 55_000, monthlyDebts: 0 }, 'conventional', { backRatio: 202.5, cash: 25_191.92 }, { cash: 107_603 }],
    ['cook', 300_000, { cash: 30_000 }, 'fha', { cash: 7_530.11 }, { cash: 37_531 }],
  ]
  it.each(rows)('%s at $%i: names the loan that comes closest, and the least that would do', (name, price, who, closest, short, wanted) => {
    const [s, place] = [buyer(who), REAL[name]]
    const answer = evaluateHome(s, place, RATES, price)
    expect(answer.best).toMatchObject({ program: closest, affordable: false })
    expect(broken(answer.best!)).toEqual(short)
    const { ways } = waysToReach(s, answer)
    expect(Object.fromEntries(ways.map((w) => [w.id, w.to]))).toEqual(wanted)

    expect(anyLoan(s, place, price)).toBe(false)
    for (const { id, to } of ways) {
      const ask = (who: typeof lends, n: number) => (id === 'rate' ? who(s, place, price, n) : who({ ...s, ...(id === 'cash' ? { cash: n } : { annualIncome: n }) }, place, price))
      expect([ask(lends, to), ask(anyLoan, id === 'rate' ? to + 0.02 : to - 50)], `${id} of ${to}`).toEqual([true, false])
    }
  })

  it('names the loan one raise comes closest to fixing, next to what the buyer has', () => {
    let [one, none] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 3e6), (s, place, price) => {
      const { best, offers } = evaluateHome(s, place, RATES, price)
      if (!best || best.affordable) return
      const raise = ({ needs }: HomeOffer) => Math.min((needs.annualIncome ?? Infinity) / Math.max(1, s.annualIncome), (needs.cash ?? Infinity) / Math.max(1, s.cash))
      const wrongSize = (o: HomeOffer) => o.checks.some((c) => !c.ok && (c.rule === 'loanLimit' || c.rule === 'loanFloor'))
      const others = offers.filter((o) => inPlay(s, o.program) && o.position && o !== best)
      if (!others.length) return
      for (const o of others) expect(raise(best), `${best.program} before ${o.program}`).toBeLessThanOrEqual(raise(o))
      if (raise(best) < Infinity) one++
      else {
        none++
        // Where no single raise would do, a loan of a size nobody makes is the last one to name.
        if (wrongSize(best)) for (const o of others) expect(wrongSize(o), `${best.program} before ${o.program}`).toBe(true)
      }
    }), runs(2_000))
    expect(Math.min(one, none)).toBeGreaterThan(20)
  })

  it('charges the dearer mortgage insurance only for the debt ratio it is for', () => {
    // Insurance costs more above 45% of income. This home takes far less than that and only lacks cash, but a limit of 50% brought the dearer price along.
    const s = buyer({ annualIncome: 130_000, cash: 15_000, creditScore: 660, firstTimeBuyer: true, program: 'conventional' })
    const at = (debtLimitPercent: number, cash = s.cash) => evaluateHome({ ...s, debtLimitPercent, cash }, REAL.travis, RATES, 400_000)
    expect(broken(at(50).best!)).toEqual({ cash: expect.any(Number) })
    expect(at(50).best!.position).toEqual(at(45).best!.position)
    // What it says is missing is what is missing.
    const short = at(50).best!.checks.find((c) => c.rule === 'cash')!.over
    expect([at(50, 15_000 + short + 0.01).best!.affordable, at(50, 15_000 + short - 1).best!.affordable]).toEqual([true, false])
    // With half that income it is over both. At the dearer price they would also be some dollars short for the reserves, so what comes closest is 45%.
    const limit = (cash: number) => evaluateHome({ ...s, annualIncome: 65_000, debtLimitPercent: 50, cash }, REAL.travis, RATES, 400_000).best!.checks.find((c) => c.rule === 'backRatio')!.limit
    expect([limit(15_000 + short + 1), limit(15_000 + short + 1_000)]).toEqual([0.45, 0.5])

    let [same, dearer, few] = [0, 0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 900_000), between(0, 1), (random, place, price, part) => {
      const buyer = { ...random, program: 'conventional' as const, creditScore: 620 + Math.round(part * 100), cash: price * 0.12 * part, annualIncome: price * (0.22 + part * 0.25), termYears: 30 as const }
      const [low, high] = [45, 50].map((debtLimitPercent) => evaluateHome({ ...buyer, debtLimitPercent }, place, RATES, price).best)
      if (!low?.position || !high?.position || low.affordable || high.affordable) return
      const ratio = (o: typeof low) => o.checks.find((c) => c.rule === 'backRatio')
      // Over 45% the dearer price is the right one, because it is what the higher limit takes. Under it, that limit changes nothing.
      if (ratio(low)?.ok !== false) {
        same++
        expect(high.position).toEqual(low.position)
      } else if (ratio(high)!.limit === 0.5) dearer++
      else {
        // Staying at 45% is right for someone who couldn't pay for the higher limit either, whatever they earn.
        few++
        const annualIncome = ((high.position.monthly.total + buyer.monthlyDebts) * 12) / 0.47
        expect(evaluateHome({ ...buyer, debtLimitPercent: 50, annualIncome }, place, RATES, price).best!.affordable).toBe(false)
      }
    }), runs(400))
    expect(Math.min(same, dearer)).toBeGreaterThan(30)
    expect(few).toBeLessThan(dearer / 20)
  })

  it('counts the full tax when the income it takes is past the line for first-time buyers', () => {
    // Washington, DC: up to $209,340 a year they pay half. Past that, less is left for the down payment, so the loan is larger.
    const dc = placeOf(getArea('district-of-columbia-dc')!)
    const s = buyer({ annualIncome: 150_000, monthlyDebts: 1_500, cash: 90_000, firstTimeBuyer: true })
    const need = (place: Place) => evaluateHome(s, place, RATES, 790_000).needs.annualIncome!
    const works = (annualIncome: number) => evaluateHome({ ...s, annualIncome }, dc, RATES, 790_000).best!.affordable
    expect(need(dc)).toBeGreaterThan(209_340)
    expect([works(need(dc) + 0.5), works(need(dc) - 5)]).toEqual([true, false])
    // If the lower tax had no such line, $1,000 less would do.
    const always = { ...dc, closing: { ...dc.closing, firstTime: { ...dc.closing.firstTime!, income: Infinity } } }
    expect(need(always)).toBeLessThan(need(dc) - 1_000)
  })

  it('tells "over your own limit" from "no lender would"', () => {
    const might = (who: Partial<Scenario>, price: number) => lenderMightApprove(buyer(who), REAL.travis, RATES, price)
    // 43.2% of income with an FHA loan: over the buyer's 36%, inside a lender's 50%.
    expect(might({ annualIncome: 150_000, cash: 90_000, creditScore: 680 }, 600_000)).toMatchObject({ program: 'fha', affordable: true })
    expect(anyLoan(buyer({ annualIncome: 150_000, cash: 90_000, creditScore: 680, debtLimitPercent: 50 }), REAL.travis, 600_000)).toBe(true)
    expect(might({ annualIncome: 150_000, cash: 90_000 }, 900_000)).toBeNull()
    expect(might({ annualIncome: 200_000, cash: 80_000, monthlyDebts: 0 }, 700_000)).toBeNull()
    expect(might({ annualIncome: 150_000, cash: 90_000, debtLimitPercent: 50 }, 700_000)).toBeNull()
    // Someone who can pay for all of it. A small loan passes at any score, but it said so only for low ones. The FHA loan takes the most to close.
    const saver = { annualIncome: 22_000, cash: 700_000, monthlyDebts: 350 }
    for (const [creditScore, program] of [[590, 'fha'], [760, 'conventional']] as const) {
      const s = buyer({ ...saver, creditScore })
      expect(evaluateHome(s, REAL.travis, RATES, 220_000)).toMatchObject({ best: { affordable: false }, payCash: expect.any(Number) })
      const loan = might(s, 220_000)!
      expect(loan, `${creditScore}`).toMatchObject({ program, affordable: true })
      expect(loan.position!.loan).toBeGreaterThan(3_000)
      expect(apply(program, { ...s, debtLimitPercent: 50 }, REAL.travis, MARKET[30], 220_000, loan.position!.down)).toMatchObject({ approved: true })
    }
    expect(might({ ...saver, program: 'cash' }, 220_000)).toBeNull()
  })
  it('sees the loan that someone could get who can also pay for all of it', () => {
    // The one that fits under 45% of income took more cash at closing than paying for all of the home. That hid the larger one that fits under 50%.
    let [lent, hidden] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, between(100_000, 1_500_000), between(0.36, 0.5), (random, place, any, share) => {
      const price = Math.round(any)
      const rich: Scenario = { ...random, program: 'conventional', down: { kind: 'best' }, debtLimitPercent: 36, creditScore: Math.max(640, random.creditScore), cash: price * 1.3 + 100_000 }
      const outright = evaluateHome({ ...rich, program: 'cash' }, place, RATES, price).best!.position!
      // The share of their income that the home and the debts take without a loan.
      const s = { ...rich, annualIncome: ((outright.monthly.total + rich.monthlyDebts) * 12) / share }
      const useful = [10_000, 20_000, 40_000, 80_000, 160_000].some((size) => {
        const { approved, cashNeeded } = apply('conventional', { ...s, debtLimitPercent: 50 }, place, MARKET[s.termYears], price, price - size)
        return size < price * 0.9 && approved && cashNeeded <= outright.cash.total
      })
      const found = lenderMightApprove(s, place, RATES, price)?.position
      // No help if it takes more cash at closing than paying for all of it.
      if (found) expect(found.cash.total, `${share} of income, ${price}`).toBeLessThanOrEqual(outright.cash.total + 0.01)
      if (!useful) return
      lent++
      if (share > 0.44 && share < 0.45) hidden++
      expect(found?.loan ?? 0, `${share} of income, ${price}`).toBeGreaterThan(0)
    }), runs(800))
    expect(lent).toBeGreaterThan(300)
    expect(hidden).toBeGreaterThan(10)
  })
  it('goes by the down payment they typed', () => {
    // They could pay for all of it, and some typed that much. With 20% down a loan would pass, but that isn't what they asked.
    let [other, everything] = [0, 0]
    fc.assert(fc.property(scenarioArb.filter((s) => s.debtLimitPercent < 50 && s.program !== 'cash' && s.down.kind !== 'best'), placeArb, between(100_000, 1_500_000), fc.boolean(), (random, place, any, all) => {
      const price = Math.round(any)
      const s: Scenario = { ...random, cash: price * 1.3 + 100_000, ...(all ? { down: { kind: 'dollars', value: price } } : {}) }
      const lent = (who: Scenario) => evaluateHome({ ...who, debtLimitPercent: 50 }, place, RATES, price).offers.some((o) => inPlay(who, o.program, price) && o.affordable && o.position!.loan > 0)
      const passes = lent(s)
      if (!passes && lent({ ...s, down: { kind: 'percent', value: 20 } })) all ? everything++ : other++
      expect(lenderMightApprove(s, place, RATES, price) !== null, `${price}`).toBe(passes)
    }), runs(1_000))
    expect(Math.min(other, everything), `${other}, ${everything}`).toBeGreaterThan(20)
  })
  it('says so exactly when a lender would, with a purchase that passes', () => {
    let [yes, no, several] = [0, 0, 0]
    fc.assert(fc.property(scenarioArb.filter((s) => s.debtLimitPercent < 50 && s.program !== 'cash'), placeArb, between(0.7, 1.6), (random, place, times) => {
      // Too little to pay for all of it. Then every purchase takes a loan.
      const s: Scenario = { ...random, down: { kind: 'best' } }
      const price = Math.round(Math.max(60_000, s.cash, (evaluate(s, place, RATES).best?.price ?? 0) * times))
      const at50 = { ...s, debtLimitPercent: 50 }
      const loan = lenderMightApprove(s, place, RATES, price)
      if (!loan) { no++; expect(anyLoan(at50, place, price), `${price}`).toBe(false); return }
      yes++
      expect(inPlay(s, loan.program)).toBe(true)
      expect(apply(loan.program, at50, place, MARKET[s.termYears], price, loan.position!.down).approved, `${loan.program}, $${price}`).toBe(true)
      // Of all that pass, it is one of the cheapest. The notes that come with it are about this one.
      const passing = evaluateHome(at50, place, RATES, price).offers.filter((o) => inPlay(s, o.program, price) && o.affordable && o.position!.loan > 0)
      if (passing.length > 1) several++
      expect(loan.position!.monthly.total).toBeLessThanOrEqual(Math.min(...passing.map((o) => o.position!.monthly.total)) + 1.01)
    }), runs(800))
    expect(Math.min(yes, no)).toBeGreaterThan(100)
    expect(several).toBeGreaterThan(50)
  })
})

describe('a down payment that stands in the way', () => {
  const ask = (s: Scenario, place: Place, price: number) => ({ answer: evaluateHome(s, place, RATES, price), first: waysToReach(s, evaluateHome(s, place, RATES, price)).ways[0] })

  it('offers one that works, which costs the buyer nothing more', () => {
    const s = buyer({ down: { kind: 'percent', value: 20 } })
    const { answer, first } = ask(s, REAL.travis, 320_000)
    expect(broken(answer.best!)).toEqual({ cash: expect.any(Number) })
    expect(first).toMatchObject({ id: 'lessDown', change: { down: { kind: 'dollars', value: first.to } } })
    expect(first.to + first.by).toBeCloseTo(64_000, 6)
    // A smaller down payment, on the other hand, can leave a payment the income doesn't carry.
    const rich = buyer({ annualIncome: 95_000, cash: 200_000, down: { kind: 'dollars', value: 15_000 } })
    const other = ask(rich, REAL.travis, 320_000)
    expect(broken(other.answer.best!)).toEqual({ backRatio: expect.any(Number) })
    expect(other.first).toMatchObject({ id: 'moreDown' })
    for (const [who, way] of [[s, first], [rich, other.first]] as const) expect(lends({ ...who, ...way.change }, REAL.travis, 320_000)).toBe(true)
    // Also where no loan takes the one that was typed.
    const small = ask(buyer({ down: { kind: 'percent', value: 2 } }), REAL.travis, 250_000)
    expect([small.answer.best, small.first.id]).toEqual([null, 'moreDown'])
  })
  it('names the one closest to what was typed', () => {
    // Someone who wants to put 3% down heard "Put $45,920 down, $38,780 more". An FHA loan takes $8,330.
    const s = buyer({ annualIncome: 96_000, monthlyDebts: 0, cash: 71_000, creditScore: 700, down: { kind: 'percent', value: 3 } })
    const { first } = ask(s, REAL.baltimoreCity, 238_000)
    expect(first).toMatchObject({ id: 'moreDown', to: 8_330, by: 1_190 })
    expect(evaluateHome({ ...s, ...first.change }, REAL.baltimoreCity, RATES, 238_000).best).toMatchObject({ program: 'fha', affordable: true })
  })
  it('does so exactly when another one would do', () => {
    let [yes, no, whole, closer] = [0, 0, 0, 0]
    fc.assert(fc.property(scenarioArb.filter((s) => s.down.kind !== 'best' && s.program !== 'cash'), placeArb, between(60_000, 1.2e6), (s, place, price) => {
      const { answer, first } = ask(s, place, price)
      if (answer.best?.affordable) return void expect(answer.otherDown).toBeNull()
      const free: Scenario = { ...s, down: { kind: 'best' } }
      if (answer.otherDown === null) {
        no++
        expect(anyLoan(free, place, price)).toBe(false)
      } else {
        yes++
        expect(first.change).toEqual({ down: { kind: 'dollars', value: answer.otherDown } })
        expect(lends(free, place, price)).toBe(true)
        // The amount it names works when someone types it. One in three used to be a dollar off, and the page then named it again.
        const typed = evaluateHome({ ...s, down: { kind: 'dollars', value: answer.otherDown } }, place, RATES, price)
        expect(typed.best?.affordable, `$${answer.otherDown} down`).toBe(true)
        expect(typed.best!.program).toBe(answer.otherLoan)
        // It names that loan, unless it is the one that comes closest anyway.
        expect(first.loan).toBe(answer.otherLoan === answer.best?.program ? undefined : answer.otherLoan)
        if (Number.isInteger(answer.otherDown)) whole++
        // Nothing between the typed amount and this one works, says the stand-in lender. A lender lets a few dollars pass, so stay clear of the end.
        if (first.by < 1_000) return
        closer++
        const typedOne = first.id === 'lessDown' ? answer.otherDown + first.by : answer.otherDown - first.by
        for (const part of [0.1, 0.4, 0.7, 0.9]) {
          const down = typedOne + (answer.otherDown - typedOne) * part
          for (const id of PROGRAMS) if (inPlay(free, id)) expect(apply(id, s, place, MARKET[s.termYears], price, down).approved, `${id} with $${down} down`).toBe(false)
        }
      }
    }), runs(600))
    expect(closer).toBeGreaterThan(20)
    expect(Math.min(yes, no)).toBeGreaterThan(30)
    // Now and then no whole dollar works, because both limits leave less than one.
    expect(whole).toBeGreaterThan(yes * 0.98)
  })
  it('is an amount for the loan it was worked out for, right up to the highest price', () => {
    // "About $53,843 (leave it out and the best one is chosen)", it said, and then "No, it does not fit" to whoever left it out. That was how
    // far off an FHA loan was, and a conventional one let it pass as 5%. Below the highest price it was $85,982 where 20% is $86,000.
    const seen = { below: 0, above: 0 }
    let [offered, whole, only] = [0, 0, 0]
    fc.assert(fc.property(scenarioArb.filter((s) => s.down.kind !== 'best' && s.program !== 'cash'), placeArb, fc.oneof(between(-3_000, 0), between(-60, 0), between(1, 120)), (random, place, by) => {
      const s: Scenario = { ...random, annualIncome: Math.round(random.annualIncome), cash: Math.round(random.cash) }
      const free: Scenario = { ...s, down: { kind: 'best' } }
      const top = evaluate(free, place, RATES).best?.price ?? 0
      const price = Math.round(top + by)
      if (price < 40_000) return
      const { answer } = ask(s, place, price)
      if (by > 0) seen.above++
      if (answer.otherDown === null) return
      if (by <= 0) seen.below++
      offered++
      if (Number.isInteger(answer.otherDown)) whole++
      expect(answer.otherDown).toBeGreaterThanOrEqual(0)
      // "Put $1,844,261 down", it said about a $1,844,261 home: all of it but seven cents. That is paying cash.
      expect(price - answer.otherDown).toBeGreaterThanOrEqual(1)
      expect(evaluateHome(free, place, RATES, price).best?.affordable, `$${price} with the down payment left out`).toBe(true)
      // And the highest price with it reaches this home, give or take what a dollar down is worth.
      const given: Scenario = { ...s, down: { kind: 'dollars', value: answer.otherDown } }
      const { best } = evaluate(given, place, RATES)
      if (!best) {
        // Except for a home over the highest price that fits by half a cent, with the smallest jumbo loan there is. No lower price works with so much down.
        const { affordable, position } = evaluateHome(given, place, RATES, price).best!
        expect([price > top, affordable, position!.loan < place.limits.conforming + 1], `$${price} with $${answer.otherDown} down`).toEqual([true, true, true])
        only++
        return
      }
      expect(price - best.price, `$${price} with $${answer.otherDown} down`).toBeLessThan(answer.otherDown ? price / answer.otherDown + 2 : 2)
    }), {
      ...runs(3_000),
      // With a VA loan and nothing down, this home takes $39,231.003 of the $39,231 there is. "Put -$1 down", it said.
      examples: [[
        buyer({
          annualIncome: 486_349, monthlyDebts: 1_253.3745, cash: 39_231, creditScore: 762, firstTimeBuyer: true, va: 'first', debtLimitPercent: 47, reserveMonths: 5, termYears: 15,
          down: { kind: 'percent', value: 3.5 }, ratePercent: 5.341, insurancePerYear: 2_880, closingPercent: 2.222, hoaPerMonth: 393.0345,
        }),
        {
          ...PLACE, state: 'TX', tax: [{ rate: 0.00608027, exempt: 25_000 }, { rate: 0.010120125, exempt: 50_000 }], insurance: { premium: 3_892.0524, value: 496_674.71 },
          limits: { baseline: 855_400, conforming: 977_500, fha: 977_500 },
          closing: { settlement: 5_999.964, settlementRate: 0, transfer: [{ rate: 0.025, exempt: 400_000 }], loan: 0.00004278, loanStep: { from: 60_009, rate: 0.0005001805 } },
        },
        1.002261,
      ], [
        buyer({
          annualIncome: 249_996, monthlyDebts: 0, cash: 2_309_235, creditScore: 736, firstTimeBuyer: true, debtLimitPercent: 50, reserveMonths: 9, termYears: 15, program: 'jumbo',
          down: { kind: 'percent', value: 3.5 }, propertyTaxPercent: 0.224, closingPercent: 0.467, hoaPerMonth: 673.7031,
        }),
        { ...PLACE, insurance: { premium: 3_578.2704, value: 1_599_977.35 }, limits: { baseline: 855_400, conforming: 855_400, fha: 556_010 } },
        1.002142,
      ]],
    })
    expect(Math.min(seen.below, seen.above), JSON.stringify(seen)).toBeGreaterThan(400)
    // The pinned one, and hardly ever another.
    expect([only >= 1, only < 5], String(only)).toEqual([true, true])
    // Trying only one whole dollar, it would be 0.97.
    expect(whole / offered).toBeGreaterThan(0.982)
  })

  it('is not one that only passes because a lender overlooks a few dollars', () => {
    // 3.5% of a $143,848 home is $5,034.68, and with $5,034 the cash is enough. But whoever leaves the amount out gets the full 3.5%, and heard no.
    const s = buyer({ annualIncome: 90_000, monthlyDebts: 0, cash: 20_000, creditScore: 626, down: { kind: 'percent', value: 3.5 } })
    const free: Scenario = { ...s, down: { kind: 'best' } }
    const price = evaluate(free, REAL.us, RATES).best!.price + 1
    const fits = (who: Scenario) => evaluateHome(who, REAL.us, RATES, price).best!.affordable
    expect([fits({ ...s, down: { kind: 'dollars', value: Math.floor(price * 0.035) } }), fits(free)]).toEqual([true, false])
    expect(ask(s, REAL.us, price).answer.otherDown).toBeNull()
  })

  it('is the percentage they typed in whole dollars, where its cents are all that is in the way', () => {
    // 5% of a $310,676 home is $15,533.80, some cents more than there is. "Put $15,456 down, $78 less", it said, and $15,533 will do.
    let [near, far] = [0, 0]
    for (const place of Object.values(REAL)) for (const value of [5, 10, 15, 20, 25]) for (const annualIncome of [90_000, 140_000]) for (const cash of [40_000, 80_000, 200_000]) {
      const s = buyer({ annualIncome, cash, creditScore: 700, monthlyDebts: 200, down: { kind: 'percent', value } })
      const price = (evaluate(s, place, RATES).best?.price ?? 0) + 1
      const { otherDown } = ask(s, place, price).answer
      if (otherDown === null) continue
      const typed = (price * value) / 100
      const whole = [Math.floor(typed), Math.ceil(typed)].filter((dollars) => evaluateHome({ ...s, down: { kind: 'dollars', value: dollars } }, place, RATES, price).best?.affordable)
      if (whole.length) expect(whole, `${value}% of $${price}`).toContain(otherDown)
      if (whole.length) near++
      else far++
    }
    expect(Math.min(near, far), `${near} near, ${far} far`).toBeGreaterThan(20)
  })
})

describe('a home that takes more of the income than there is', () => {
  it('names an amount that adds up with how much less someone would have to owe', () => {
    let both = 0
    const cents = fc.constantFrom(0.003, 0.3, 0.9)
    fc.assert(fc.property(scenarioArb, placeArb, fc.integer({ min: 100, max: 800 }), fc.integer({ min: 500, max: 3_000 }), fc.integer({ min: 10, max: 60 }), cents, (random, place, thousands, monthlyDebts, percent, rest) => {
      const price = thousands * 1_000
      const poor: Scenario = { ...random, program: 'conventional', creditScore: 740, cash: 2e6, monthlyDebts, down: { kind: 'percent', value: percent }, annualIncome: 0, debtLimitPercent: 36 }
      const { monthly } = evaluateHome({ ...poor, annualIncome: 1e7 }, place, RATES, price).best!.position ?? { monthly: null }
      if (!monthly) return
      // $400 and a little over what the income allows.
      const s = { ...poor, annualIncome: ((monthly.total + monthlyDebts - 400 - rest) * 12) / 0.36 }
      const answer = evaluateHome(s, place, RATES, price)
      const over = answer.best && /Housing plus debts are (\$[\d,]+) a month over/.exec(brokenRules(answer.best, s).join(' '))
      const less = waysToReach(s, answer).ways.find((w) => w.id === 'debts')
      if (!over || !less) return
      both++
      expect([less.by, parseMoney(over[1])], `$${price}: ${JSON.stringify(s)}`).toEqual([401, 401])
    }), runs(600))
    expect(both).toBeGreaterThan(300)
  })
})

describe('a home that takes more cash than there is', () => {
  it('names a shortage that adds up with what the home takes', () => {
    // "$8,001 short", for someone with $5,000 who was told to have $13,000: 3.5% down comes out a hair over $7,000.
    const s = buyer({ annualIncome: 120_000, monthlyDebts: 0, cash: 5_000, closingPercent: 3, reserveMonths: 0 })
    expect(brokenRules(evaluateHome(s, REAL.us, RATES, 200_000).best!, s)).toEqual(['Cash is $8,000 short of the down payment and closing costs.'])
    let named = 0
    fc.assert(fc.property(scenarioArb, placeArb, fc.integer({ min: 60, max: 900 }), fc.constantFrom(null, 2, 3, 4), (random, place, thousands, closingPercent) => {
      const who: Scenario = { ...random, cash: Math.round(random.cash / 10), closingPercent, down: { kind: 'best' } }
      for (const offer of evaluateHome(who, place, RATES, thousands * 1_000).offers) {
        const short = offer.position && /Cash is (\$[\d,]+) short/.exec(brokenRules(offer, who).join(' '))
        if (!short) continue
        named++
        expect(parseMoney(short[1]), `${offer.program}, $${thousands},000: ${JSON.stringify(who)}`).toBe(enough(offer.position!.cash.total) - who.cash)
      }
    }), runs(500))
    expect(named).toBeGreaterThan(500)
  })
})

describe('a home that only cash can buy', () => {
  it('says so exactly when no loan works and there is enough for all of it', () => {
    let [yes, no] = [0, 0]
    fc.assert(fc.property(scenarioArb.filter((s) => s.program !== 'cash'), placeArb, between(60_000, 900_000), between(0.5, 2), between(0, 1), (random, place, price, share, poorer) => {
      const s = { ...random, cash: price * share, annualIncome: random.annualIncome * poorer }
      const { payCash, best } = evaluateHome(s, place, RATES, price)
      if (best?.affordable) return void expect(payCash).toBeNull()
      const paid = apply('cash', s, place, MARKET[s.termYears], price, price)
      expect(payCash !== null).toBe(paid.approved)
      if (payCash === null) return void no++
      yes++
      expect(payCash).toBeCloseTo(paid.cashNeeded, 2)
      expect(waysToReach(s, evaluateHome(s, place, RATES, price)).ways).toContainEqual(expect.objectContaining({ id: 'payCash', to: enough(payCash) }))
    }), runs(800))
    expect(Math.min(yes, no)).toBeGreaterThan(80)
  })
  it('never comes with a loan that takes more cash at closing than it brings', () => {
    let [without, small] = [0, 0]
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 900_000), between(0, 150), (random, place, price, spare) => {
      // Above 45% of income other prices apply, and of two loans that work the one with the lower payment is named.
      const s: Scenario = { ...random, debtLimitPercent: Math.min(random.debtLimitPercent, 45), program: 'conventional', down: { kind: 'best' }, cash: price * 1.5 }
      const paid = evaluateHome(s, place, RATES, price).offers.find((o) => o.program === 'cash')!.position!
      // Earning enough to keep the home without a loan, and to pay a little for one.
      const buyer = { ...s, annualIncome: ((paid.monthly.total + s.monthlyDebts + spare) / s.debtLimitPercent) * 1200 }
      const { offers } = evaluateHome(buyer, place, RATES, price)
      const offer = offers.find((o) => o.program === 'conventional')!
      if (!offer.affordable) return
      const { loan, cash } = offer.position!
      // With this income: first-time buyers who earn little pay less in taxes, with a loan or without.
      expect(cash.total).toBeLessThanOrEqual(offers.find((o) => o.program === 'cash')!.position!.cash.total + 0.01)
      if (loan > 0) return void small++
      without++
      // And where a loan does leave more in the bank, it isn't left out.
      expect(apply('conventional', buyer, place, MARKET[s.termYears], price, price * 0.95 - 5_000).approved).toBe(false)
    }), runs(1_600))
    expect(Math.min(without, small)).toBeGreaterThan(60)
  })
  it('takes a down payment of the whole price as paying cash', () => {
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 900_000), between(0.5, 1.5), fc.boolean(), (random, place, price, share, dollars) => {
      const s = { ...random, cash: price * share }
      const all = evaluateHome({ ...s, program: 'best', down: dollars ? { kind: 'dollars', value: Math.ceil(price) } : { kind: 'percent', value: 100 } }, place, RATES, price)
      const cash = evaluateHome({ ...s, program: 'cash', down: { kind: 'best' } }, place, RATES, price)
      expect(all.best).toEqual(cash.best)
      expect(all.best!.position!.loan).toBe(0)
    }), runs(300))
  })
})

describe('a loan that is too big', () => {
  it('is measured against the most this county allows', () => {
    // Middlesex County, MA. It used to say "over the $855,400 limit", which is the national one, and doubled the gap.
    const s = buyer({ annualIncome: 260_000, cash: 250_000, debtLimitPercent: 43 })
    const { offers } = evaluateHome(s, placeOf(getArea('fips-25017')!), RATES, 1_220_000)
    for (const id of ['conventional', 'fha'] as const) {
      const { checks, position } = offers.find((o) => o.program === id)!
      expect(checks.find((c) => c.rule === 'loanLimit')!.over, id).toBeCloseTo(position!.loan - 977_500, 2)
    }
    let seen = 0
    let less = 0
    // Half of them with the smallest down payments, which few of the rest have.
    fc.assert(fc.property(scenarioArb, placeArb, between(300_000, 3e6), fc.option(between(3, 4.9), { freq: 2 }), (any, place, price, low) => {
      const who: Scenario = low === null ? any : { ...any, firstTimeBuyer: true, down: { kind: 'percent', value: low } }
      for (const { program, checks, position } of evaluateHome(who, place, RATES, price).offers) {
        const limit = checks.find((c) => c.rule === 'loanLimit' && !c.ok)
        if (!limit) continue
        seen++
        // A first-time buyer's 3% down only goes up to the national limit. Larger loans take 5%.
        const most = program === 'fha' ? place.limits.fha : position!.ltv > 0.9502 ? place.limits.baseline : place.limits.conforming
        expect(limit.over).toBeCloseTo(position!.loan - most, 2)
        const more = program !== 'fha' && place.limits.conforming > most
        expect(limit.largerFrom).toEqual(more ? expect.closeTo(0.05, 9) : undefined)
        if (more) less++
      }
    }), runs(600))
    expect(seen).toBeGreaterThan(200)
    expect(less).toBeGreaterThan(20)
  })

  it('is the one that is least over its limit', () => {
    // A conventional loan is $224,600 too large here. The FHA loan was named instead, $508,450 over, for its lower payment.
    const answer = evaluateHome(buyer({ annualIncome: 400_000, cash: 500_000, monthlyDebts: 0, down: { kind: 'percent', value: 10 } }), REAL.travis, RATES, 1_200_000)
    expect(answer.best!.program).toBe('conventional')
    expect(broken(answer.best!)).toEqual({ loanLimit: 224_600 })
    let checked = 0
    // Plenty of income and savings, and a small down payment: the size of the loan is what's left to be in the way. VA loans have no limit.
    fc.assert(fc.property(scenarioArb, placeArb, between(700_000, 3_000_000), between(3.5, 19), (any, place, price, value) => {
      const s: Scenario = { ...any, annualIncome: any.annualIncome + 1e6, cash: any.cash + 1e6, va: 'none', program: 'best', down: { kind: 'percent', value } }
      const { best, offers } = evaluateHome(s, place, RATES, price)
      const size = (o: HomeOffer) => o.checks.find((c) => !c.ok && (c.rule === 'loanLimit' || c.rule === 'loanFloor'))?.over ?? 0
      const stuck = (o: HomeOffer) => o.position !== null && o.needs.annualIncome === null && o.needs.cash === null
      // Where a raise or more savings would do, that decides.
      if (!best || best.affordable || !stuck(best)) return
      const others = offers.filter((o) => o !== best && inPlay(s, o.program) && stuck(o))
      for (const o of others) expect(size(o), `${o.program} against ${best.program}`).toBeGreaterThanOrEqual(size(best))
      if (others.some((o) => size(o) > size(best) && size(best) > 0)) checked++
    }), runs(600))
    expect(checked).toBeGreaterThan(60)
  })

  it('says when putting more down allows a larger one', () => {
    // The Bronx, where loans go up to $1,224,750 from 5% down. "Over the $855,400 limit" sounded like the end of it.
    const s = buyer({ annualIncome: 400_000, cash: 300_000, firstTimeBuyer: true, program: 'conventional' })
    const says = (down: number, price: number) =>
      brokenRules(evaluateHome({ ...s, down: { kind: 'percent', value: down } }, placeOf(getArea('fips-36005')!), RATES, price).best!, s).join(' ')
    expect(says(3, 1_000_000)).toContain('The loan is $114,600 over the $855,400 limit for less than 5% down.')
    expect(says(5, 1_000_000)).not.toContain('limit')
    expect(says(5, 1_400_000)).toContain('The loan is $105,250 over the $1,224,750 limit.')
  })
})

describe('a home that fits', () => {
  it.each([
    ['sarasota', 437_000, { annualIncome: 48_000, monthlyDebts: 0, cash: 600_000 }], ['maricopa', 932_000, { monthlyDebts: 0, cash: 600_000 }],
  ] as const)('%s at $%i: of two loans with the same payment, takes the one that needs less cash', (name, price, who) => {
    const { best, offers } = evaluateHome(buyer(who), REAL[name], RATES, price)
    expect(best).toMatchObject({ program: 'conventional', affordable: true })
    const others = offers.filter((o) => o.affordable && o.program !== 'cash' && o.program !== 'conventional')
    expect(others.length).toBeGreaterThan(0)
    for (const o of others) {
      const dearer = o.position!.monthly.total - best!.position!.monthly.total
      expect(dearer).toBeGreaterThan(-1)
      if (dearer <= 1) expect(o.position!.cash.total).toBeGreaterThan(best!.position!.cash.total)
    }
  })
})

describe('when no loan can be used for a home', () => {
  const why = (who: Partial<Scenario>, price = 350_000) => {
    const s = buyer({ annualIncome: 150_000, cash: 90_000, ...who })
    return closedTo(s, REAL.travis, RATES, price, evaluateHome(s, REAL.travis, RATES, price))
  }
  it('says why, and what the least would be', () => {
    expect(why({ down: { kind: 'percent', value: 2 } })).toBe('No loan takes 2% down on this home. The least is $12,250 (3.5%), with an FHA loan.')
    expect(why({ down: { kind: 'dollars', value: 9_000 }, firstTimeBuyer: true })).toBe('No loan takes $9,000 down on this home. The least is $10,500 (3%), with a conventional loan.')
    expect(why({ creditScore: 480 })).toBe('No loan is open at this credit score. FHA loans start at a score of 500, conventional loans at 600.')
    expect(why({ program: 'jumbo' })).toBe('Jumbo loans start above $855,400 here.')
    expect(why({ program: 'va' })).toMatch(/veterans/)
    // Someone who pays cash has no down payment to set, so one that was typed for a loan is no obstacle.
    const paid = buyer({ cash: 400_000, program: 'cash', down: { kind: 'percent', value: 20 } })
    expect(evaluateHome(paid, REAL.travis, RATES, 350_000).best).toMatchObject({ program: 'cash', affordable: true, position: { down: 350_000, loan: 0 } })
  })
  it('adds what the loan it names depends on', () => {
    // It named an FHA loan for a condo, and only after a click did it say that the building needs approval.
    const FHA = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    const notes = (change: Partial<Scenario>) => {
      const s = buyer({ annualIncome: 90_000, cash: 30_000, monthlyDebts: 0, homeType: 'condo', hoaPerMonth: 250, down: { kind: 'percent', value: 3 }, ...change })
      const answer = evaluateHome(s, REAL.travis, RATES, 200_000)
      return [answer.best, answer.otherLoan, homeCautions(s, answer, REAL.travis, RATES)]
    }
    expect(notes({})).toEqual([null, 'fha', [FHA]])
    // Also for someone who can't pay that much down.
    expect(notes({ cash: 6_000 })).toEqual([null, null, [FHA]])
    expect(notes({ homeType: 'house' })).toEqual([null, 'fha', []])
    // With 3% down, a first-time buyer gets a conventional loan. Without it, that is the least again.
    expect(notes({ firstTimeBuyer: true, down: { kind: 'percent', value: 2 } })).toEqual([null, 'conventional', []])
    // Someone who asked about one kind of loan hears about no other.
    expect(notes({ program: 'fha' })).toEqual([null, 'fha', [FHA]])
    expect(notes({ program: 'conventional' })).toEqual([null, 'conventional', []])
    expect(notes({ program: 'va', down: { kind: 'best' } })).toEqual([null, null, []])
  })
  it('adds what the loan depends on that a smaller household would get with another down payment', () => {
    const s = buyer({
      annualIncome: 124_000, monthlyDebts: 1_800, cash: 588_000, creditScore: 580, firstTimeBuyer: true, usdaArea: true, homeType: 'condo', hoaPerMonth: 200, down: { kind: 'dollars', value: 185_000 },
    })
    const notes = (change: Partial<Scenario>) => homeCautions({ ...s, ...change }, evaluateHome({ ...s, ...change }, REAL.us, RATES, 490_000), REAL.us, RATES)
    expect(notes({})).toEqual([
      expect.stringMatching(/With the best one an FHA loan works, at \$[\d,]+ a month\.$/),
      'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.',
    ])
    expect(notes({ homeType: 'house', hoaPerMonth: 200 })).toEqual([expect.stringMatching(/With the best one an FHA loan works, at \$[\d,]+ a month\.$/)])
  })
  it('says nothing when a loan can, however far off the buyer is', () => {
    expect(why({})).toBeNull()
    expect(why({ annualIncome: 0, cash: 0 }, 3_000_000)).toBeNull()
  })
  it('always has a reason, for every loan that can\'t be used', () => {
    fc.assert(fc.property(scenarioArb, placeArb, fc.constantFrom('best' as const, ...PROGRAMS), between(60_000, 3e6), (random, place, program, price) => {
      const s = { ...random, program }
      const answer = evaluateHome(s, place, RATES, price)
      expect(closedTo(s, place, RATES, price, answer) === null).toBe(answer.best !== null)
      for (const o of answer.offers) expect(o.unavailable === null, o.program).toBe(o.position !== null)
    }), runs(1_000))
  })
})

describe('what a home would take, for someone who gave no income and no savings', () => {
  it('asks for enough cash for the down payment shown beside it', () => {
    // That is in whole dollars, and the cash was worked out for one with cents. One buyer in fifty was $1 short with both.
    let asked = 0
    const look = (random: Scenario, place: Place, any: number) => {
      const [s, price]: [Scenario, number] = [{ ...random, down: { kind: 'best' } }, Math.round(any)]
      const filled = fillUnknowns(s, { income: false, cash: true }, place, RATES, price)
      if (!filled) return
      const { best } = evaluateHome(filled, place, RATES, price)
      expect(best!.affordable, `${price}: ${JSON.stringify(filled)}`).toBe(true)
      if (!best!.position!.loan) return
      asked++
      const shown: Scenario = { ...filled, program: best!.program, down: { kind: 'dollars', value: Math.round(best!.position!.down) } }
      expect(evaluateHome(shown, place, RATES, price).best!.affordable, `${price}: ${JSON.stringify(shown)}`).toBe(true)
      return filled.cash
    }
    // The least was for one loan, with $199,991 down. Another one was better, and only fitted with $199,990.79.
    const next = { va: 'later', monthlyDebts: 0, closingPercent: 3 } as const
    expect(look(buyer({ ...next, annualIncome: 10_300 }), REAL.us, 200_001)).toBe(207_846)
    fc.assert(fc.property(scenarioArb, placeArb, between(60_000, 1_500_000), (random, place, any) => void look(random, place, any)), runs(1_500))
    expect(asked).toBeGreaterThan(400)
    // Without a loan there is no such down payment, and a price with cents asks for no dollar more.
    expect(fillUnknowns(buyer({ ...next, program: 'cash', reserveMonths: 0 }), { income: false, cash: true }, REAL.us, RATES, 100_000.5)!.cash).toBe(103_001)
  })
  it('starts from the usual down payment, and raises it only as far as the loan limit asks', () => {
    const both = { income: true, cash: true }
    const fill = (who: Partial<Scenario>, price: number) => fillUnknowns(buyer({ monthlyDebts: 0, ...who }), both, REAL.travis, RATES, price)!
    const cases: [Partial<Scenario>, number, number, number, number][] = [
      [{ program: 'fha' }, 600_000, 5, 167_604, 73_844], [{ creditScore: 690 }, 1_070_000, 21, 248_842, 287_768], [{ program: 'conventional' }, 1_200_000, 29, 251_946, 412_553],
    ]
    for (const [who, price, percent, income, cash] of cases) {
      const filled = fill(who, price)
      expect(filled).toMatchObject({ down: { kind: 'percent', value: percent }, annualIncome: income, cash })
      expect([filled, { ...filled, annualIncome: income - 50 }, { ...filled, cash: cash - 50 }].map((s) => anyLoan(s, REAL.travis, price))).toEqual([true, false, false])
      // One percent less down, and no amount of money makes the loan small enough.
      const less = percent - 1 <= usualDown(filled.program) ? usualDown(filled.program) : percent - 1
      expect(anyLoan({ ...filled, down: { kind: 'percent', value: less }, annualIncome: 2_000_000, cash: 5_000_000 }, REAL.travis, price)).toBe(false)
    }
    // A percentage can come to a down payment with cents, and that takes no dollar more.
    for (const price of [300_001, 412_345, 555_555, 640_007]) {
      const filled = fill({ program: 'conventional' }, price)
      expect([0, -1].map((more) => evaluateHome({ ...filled, cash: filled.cash + more }, REAL.travis, RATES, price).best!.affordable), `${price}`).toEqual([true, false])
    }
  })
  it('asks for no loan at all where the savings cover the home', () => {
    const s = buyer({ annualIncome: 0, monthlyDebts: 0, cash: 500_000 })
    const filled = fillUnknowns(s, { income: true, cash: false }, REAL.travis, RATES, 310_000)!
    const { best, offers } = evaluateHome(filled, REAL.travis, RATES, 310_000)
    expect(best).toMatchObject({ affordable: true, position: { loan: 0, down: 310_000 } })
    expect(best!.position!.cash.total).toBeCloseTo(offers.find((o) => o.program === 'cash')!.position!.cash.total, 6)
    // The income is what keeps the home within the limit of 36%.
    expect(best!.position!.backRatio).toBeLessThanOrEqual(0.36)
    expect(best!.position!.monthly.total / ((filled.annualIncome - 5) / 12)).toBeGreaterThan(0.36)
  })
  it('does not let the number it replaces close a loan', () => {
    // USDA takes incomes up to $162,100. The income in the box was only a stand-in.
    const s = buyer({ annualIncome: 200_000, monthlyDebts: 0, cash: 40_000, usdaArea: true, program: 'usda' })
    const filled = fillUnknowns(s, { income: true, cash: false }, REAL.travis, RATES, 250_000)!
    expect(filled.annualIncome).toBeLessThan(162_100)
    expect(lends(filled, REAL.travis, 250_000)).toBe(true)
    expect(anyLoan({ ...filled, annualIncome: filled.annualIncome - 50 }, REAL.travis, 250_000)).toBe(false)
  })
})

describe('what the numbers can\'t show', () => {
  it('says what a condo buyer has left if the building is not approved', () => {
    const condo = buyer({ annualIncome: 95_000, cash: 45_000, creditScore: 680, homeType: 'condo', hoaPerMonth: 350, program: 'fha' })
    const note = (who: Partial<Scenario>, price: number) => { const s = { ...condo, ...who }; return homeCautions(s, evaluateHome(s, REAL.miamiDade, RATES, price), REAL.miamiDade, RATES).join(' ') }
    const [, monthly] = /^FHA only lends on condos .* In any other building a conventional loan works, at \$([\d,]+) a month\.$/.exec(note({}, 190_000))!
    const other = evaluateHome({ ...condo, program: 'conventional' }, REAL.miamiDade, RATES, 190_000).best!
    expect(other.affordable).toBe(true)
    expect(Math.round(other.position!.monthly.total)).toBe(Number(monthly.replace(',', '')))
    expect(note({ program: 'va', va: 'first' }, 190_000)).toMatch(/^VA only lends on condos in a building the VA has approved\./)
    // The down payment they typed can be all that rules the other loans out. "No loan works yet" was wrong then.
    expect(note({ down: { kind: 'percent', value: 3.5 } }, 190_000)).toMatch(new RegExp(`In any other building no loan works with this down payment\\. With the best one a conventional loan works, at \\$${monthly} a month\\.$`))
    // The conventional loan needs more than this for the same home.
    expect(note({ cash: 30_000 }, 190_000)).toMatch(/In any other building no loan works yet\.$/)
    // With an amount left out, the others only get the least that will do for the FHA loan.
    const asked = { ...condo, cash: 0 }
    const filled = fillUnknowns(asked, { income: false, cash: true }, REAL.miamiDade, RATES, 190_000)!
    expect(homeCautions(filled, evaluateHome(filled, REAL.miamiDade, RATES, 190_000), REAL.miamiDade, RATES, { income: false, cash: true })).toEqual(['FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'])
    // Where nothing works in this building either, the answer says that already.
    expect(note({ annualIncome: 20_000 }, 190_000)).toBe('FHA only lends on condos in a building HUD has approved, or with approval for the single unit.')
    expect(note({ homeType: 'house' }, 190_000)).toBe('')
    expect(note({ program: 'conventional' }, 190_000)).toBe('')
    // Someone who can pay for all of it. "In any other building a conventional loan works, at $9,000 a month" was a purchase without a loan.
    const saver = { program: 'best', va: 'first', annualIncome: 66_000, cash: 1_500_000, monthlyDebts: 0, creditScore: 740 } as const
    expect(note({ ...saver, annualIncome: 70_000, down: { kind: 'percent', value: 10 } }, 1_000_000)).toBe('VA only lends on condos in a building the VA has approved.')
    expect(note(saver, 700_000)).toMatch(/In any other building a conventional loan works, at \$[\d,]+ a month\.$/)
  })
  it('says when a rural loan depends on how many people live in the home', () => {
    const rural = buyer({ usdaArea: true, annualIncome: 150_000, cash: 60_000, monthlyDebts: 0, program: 'usda' })
    const note = (who: Partial<Scenario>, price: number) => { const s = { ...rural, ...who }; return homeCautions(s, evaluateHome(s, REAL.travis, RATES, price), REAL.travis, RATES).join(' ') }
    const [, loan, monthly] = /^In most counties USDA's income limit is \$122,800 a year for one to four people, and \$162,100 for five to eight\. For a smaller household an? (\w+) loan works, at \$([\d,]+) a month\.$/.exec(note({}, 300_000))!
    const other = evaluateHome({ ...rural, usdaArea: false, program: 'best' }, REAL.travis, RATES, 300_000).best!
    expect(other).toMatchObject({ affordable: true, program: loan.toLowerCase() })
    expect(Math.round(other.position!.monthly.total)).toBe(Number(monthly.replace(',', '')))
    expect(note({ cash: 16_000, reserveMonths: 0 }, 300_000)).toMatch(/For a smaller household no loan works yet\.$/)
    expect(note({ down: { kind: 'percent', value: 0 } }, 300_000)).toMatch(new RegExp(`For a smaller household no loan works with this down payment\\. With the best one an? ${loan} loan works, at \\$${monthly} a month\\.$`))
    expect(note({ annualIncome: 122_800 }, 300_000)).toBe('')
    // What was left out is only what this loan takes, and says nothing about the others. "For a smaller household no income is enough",
    // it said with the savings left out, next to an FHA loan that takes no more income than theirs.
    for (const unknown of [{ income: true, cash: true }, { income: true, cash: false }, { income: false, cash: true }]) {
      const filled = fillUnknowns({ ...rural, annualIncome: 150_000 }, unknown, REAL.travis, RATES, 420_000)!
      expect(filled.annualIncome).toBeGreaterThan(140_000)
      expect(homeCautions(filled, evaluateHome(filled, REAL.travis, RATES, 420_000), REAL.travis, RATES, unknown)).toEqual(["In most counties USDA's income limit is $122,800 a year for one to four people, and $162,100 for five to eight."])
    }
  })
  it('says when the income it names opens a rural loan for a larger household only', () => {
    // It told a couple in Tyler, TX to earn $134,499, and USDA stops at $122,800 for them.
    const look = (s: Scenario, place: Place, price: number) => {
      const answer = evaluateHome(s, place, RATES, price)
      const works = (annualIncome: number, usdaArea = true) => evaluateHome({ ...s, annualIncome, usdaArea }, place, RATES, price).best?.affordable ?? false
      return {
        income: waysToReach(s, answer).ways.find((w) => w.id === 'income')?.to ?? null, note: homeCautions(s, answer, place, RATES).find((c) => /USDA's income limit/.test(c)) ?? '', works,
        borrows: (answer.best?.position?.loan ?? 0) > 0,
      }
    }
    const rural = buyer({ usdaArea: true, annualIncome: 90_000, monthlyDebts: 1_000, cash: 30_000 })
    expect(look(rural, REAL.travis, 310_000).note).toBe("In most counties USDA's income limit is $122,800 a year for one to four people, and $162,100 for five to eight. For a smaller household no income is enough on its own.")
    expect(look({ ...rural, cash: 60_000 }, REAL.travis, 335_000).note).toMatch(/ For a smaller household this home takes an income of \$12\d,\d{3} a year\.$/)

    const seen = { silent: 0, more: 0, never: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, between(0, 1), between(1, 1.5), (base, place, part, up) => {
      const s: Scenario = {
        ...base, usdaArea: true, termYears: 30, down: { kind: 'best' }, program: part < 0.3 ? 'usda' : 'best', annualIncome: 85_000 + part * 37_000,
        monthlyDebts: base.monthlyDebts / 2, cash: 20_000 + part * 130_000,
        // Another loan does as well at a higher income mostly where no loan may take much of it.
        debtLimitPercent: part > 0.3 && up > 1.1 ? 28 : base.debtLimitPercent,
      }
      const price = Math.round((evaluate(s, place, RATES).best?.price ?? 0) * up)
      if (price < 60_000) return
      const { income, note, works, borrows } = look(s, place, price)
      if (income === null) return
      expect(works(income)).toBe(true)
      // With enough saved for all of it there is no lender, and nothing to say about one.
      if (!borrows) return void expect(note).toBe('')
      const said = /For a smaller household (?:this home takes an income of (\$[\d,]+) a year|(no income is enough on its own))\.$/.exec(note)
      // Everyone can earn this much, or can get another loan with it.
      if (income <= 122_800 || works(income, false)) { seen.silent++; return void expect(said).toBeNull() }
      expect(said, note).not.toBeNull()
      if (said![2]) { seen.never++; return void expect([income * 1.5, 5e6].map((n) => works(n, false))).toEqual([false, false]) }
      const theirs = parseMoney(said![1])!
      seen.more++
      expect([works(theirs, false), works(theirs - 2, false)]).toEqual([true, false])
    }), runs(2_000))
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(20)
  })
  it('gives a loan that is only named beside another the same warnings, once', () => {
    const limits = "In most counties USDA's income limit is $122,800 a year for one to four people, and $162,100 for five to eight."
    const s = buyer({ usdaArea: true, annualIncome: 122_801, homeType: 'condo' })
    const all = PROGRAMS.map((program) => ({ program }))
    expect(asides(s, all)).toEqual([
      'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.', 'VA only lends on condos in a building the VA has approved.',
      `${limits} A smaller household can't get the USDA loan here.`,
    ])
    expect(asides({ ...s, annualIncome: 122_800, homeType: 'house' }, all)).toEqual([])
    expect(asides(s, [{ program: 'conventional' }, { program: 'jumbo' }])).toEqual([])
    // One loan can be named twice: as one that fits, and as the one behind another down payment.
    expect(asides(s, [...all, ...all])).toEqual(asides(s, all))
    // What the loan takes counts for someone who didn't say what they earn.
    expect([122_800, 130_000].map((income) => asides({ ...s, homeType: 'house' }, [{ program: 'usda', income }]))).toEqual([[], [`${limits} With an income of $130,000, a smaller household can't get the USDA loan.`]])
    // Neither the building nor the limits need be said twice.
    expect(asides({ ...s, usdaArea: false }, all.slice(0, 3), ['FHA only lends on condos in a building HUD has approved, or with approval for the single unit. In any other building no loan works yet.']).filter((note) => note.startsWith('FHA'))).toEqual([])
    // Nor who can't get it, beside what a smaller household has to earn.
    expect(asides({ ...s, homeType: 'house' }, all, [limits])).toEqual(["A smaller household can't get the USDA loan here."])
    expect(asides({ ...s, homeType: 'house' }, all, [`${limits} For a smaller household no income is enough on its own.`])).toEqual([])
    expect(asides(s, all, asides(s, all))).toEqual([])
  })
  it('has nothing to say about a loan where nobody lends anything', () => {
    // Rich enough to pay for all of it, with an income that only a large household may have for this loan.
    const s = buyer({ annualIncome: 140_000, monthlyDebts: 0, cash: 3_000_000, creditScore: 680, usdaArea: true, program: 'usda', homeType: 'condo' })
    const notes = (more: Partial<Scenario>, price: number) => {
      const answer = evaluateHome({ ...s, ...more }, REAL.travis, RATES, price)
      expect(answer.best!.affordable).toBe(true)
      return { borrows: answer.best!.position!.loan > 0, notes: homeCautions({ ...s, ...more }, answer, REAL.travis, RATES).length }
    }
    // How USDA counts a household, and what the FHA loan that a smaller one gets depends on.
    expect(notes({}, 600_000)).toEqual({ borrows: true, notes: 2 })
    expect(notes({}, 2_500_000)).toEqual({ borrows: false, notes: 0 })
    expect(notes({ program: 'fha', annualIncome: 80_000 }, 600_000)).toEqual({ borrows: true, notes: 1 })
    expect(notes({ program: 'fha', annualIncome: 80_000 }, 1_720_000)).toEqual({ borrows: false, notes: 0 })
  })
  it('warns about small loans and low scores', () => {
    const note = (who: Partial<Scenario>, price: number) => { const s = buyer(who); return homeCautions(s, evaluateHome(s, PLACE, RATES, price), PLACE, RATES).join(' ') }
    expect(note({ program: 'conventional', down: { kind: 'percent', value: 20 } }, 60_000)).toMatch(/Few lenders make loans under about \$50,000/)
    expect(note({ program: 'conventional', down: { kind: 'percent', value: 20 } }, 70_000)).toBe('')
    // Someone who could pay for all of it hears that, and what it takes.
    const saver = { annualIncome: 30_000, monthlyDebts: 0, cash: 700_000 }
    const { cash, monthly } = evaluateHome(buyer({ ...saver, program: 'cash' }), PLACE, RATES, 500_000).best!.position!
    expect(note(saver, 500_000)).toBe(`Few lenders make loans under about $50,000. Paying cash works too: ${usd(enough(cash.toClose))} at closing, and ${usd(monthly.total)} a month.`)
    expect(note({ program: 'conventional', creditScore: 610 }, 200_000)).toMatch(/still want a score of 620/)
    expect(note({ program: 'conventional', creditScore: 620 }, 200_000)).toBe('')
  })
})
