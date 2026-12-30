import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { insights } from '@/components/charts/roof-geometry'
import { axisMax } from '@/components/charts/scale'
import {
  closeCall, closingOf, evaluate, evaluateHome, explain, homeCautions, incomeCeilings, insuranceLasts, leverAsides, parseMoney, placeOf, rankLevers, RULES, spotFinder, usd, walk, type Lever, type Place, type Scenario,
} from '@/engine'
import { getArea } from '@/server/places'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb, typedDown } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const at = (who: Partial<Scenario>, place: Place = REAL.travis) => {
  const s = buyer(who)
  const answer = evaluate(s, place, RATES)
  return { price: answer.best?.price ?? 0, program: answer.best?.program, ...explain(s, place, RATES, answer) }
}
const share = (value: number) => ({ kind: 'percent' as const, value })
const dollars = (value: number) => ({ kind: 'dollars' as const, value })
/** The answer, if conventional mortgage insurance cost twice our estimate. */
const twiceAsDear = <T>(run: () => T): T => {
  const times = (by: number) => { for (const table of [RULES.pmi.debtRatioUpTo45, RULES.pmi.debtRatioOver45]) for (const row of table) row.forEach((v, i) => { row[i] = v * by }) }
  times(2)
  try { return run() } finally { times(0.5) }
}

describe('what decides the price, in words', () => {
  it('blames cash when 20% down is the buyer\'s own choice', () => {
    // An earlier version said "holding at 20% down" here, as if the calculator had stopped there to avoid mortgage insurance.
    for (const [cash, price] of [[120_000, 448_324], [60_000, 210_793]]) {
      const now = at({ annualIncome: 200_000, cash, down: share(20) })
      expect(now).toMatchObject({ price, decidedBy: 'cash', title: 'Cash decides this price' })
      expect(now.detail).toMatch(/use every dollar\. The next \$1,000 saved adds about \$3,960; the next \$1,000 of income adds nothing\./)
    }
  })

  it('blames a typed down payment when neither income nor cash is short', () => {
    // By hand: FHA takes 3.5%, and $15,000 is 3.5% of $428,571.
    const now = at({ annualIncome: 200_000, cash: 150_000, down: dollars(15_000) })
    expect(now).toMatchObject({ price: 428_571, decidedBy: 'down', title: 'Your down payment decides this price', perThousand: { income: 0, cash: 0 } })
    expect(now.detail).toBe('$15,000 is 3.5% of this price, the least an FHA loan takes. Putting more down raises the price.')
    expect(at({ annualIncome: 200_000, cash: 150_000, down: dollars(16_000) }).price).toBe(457_142)

    // $60,000 is 15% of $400,000. One dollar dearer, and mortgage insurance is priced for less than 15% down.
    const edge = { annualIncome: 119_000, cash: 100_000, down: dollars(60_000) }
    expect(at(edge)).toMatchObject({ price: 400_000, decidedBy: 'down' })
    expect(at(edge).detail).toBe('At a higher price, $60,000 would be less than 15% down, and that loan costs more than you could carry. Putting more down raises the price.')
    expect(at({ ...edge, down: dollars(61_000) }).price).toBeGreaterThan(400_000)
    // With $89,000 saved, another $1,000 down leaves too little for closing costs and reserves.
    expect(at({ ...edge, cash: 89_000 })).toMatchObject({ price: 400_000, detail: expect.stringMatching(/Putting more down would take more cash than you have\.$/) })
    expect(at({ ...edge, cash: 89_000, down: dollars(61_000) }).price).toBeLessThan(400_000)
  })

  it('says so when the best purchase takes no loan, whichever one it goes by', () => {
    // There is no monthly payment on nothing.
    const saver = { annualIncome: 25_000, monthlyDebts: 0, cash: 900_000 }
    expect(at(saver)).toMatchObject({ program: 'conventional', price: 437_417, decidedBy: 'income', detail: 'You could pay cash. Taxes and insurance on a pricier home would pass your monthly limit.' })
    expect([0, 1_000].map((more) => at({ ...saver, cash: 900_000 + more }).price)).toEqual([437_417, 437_417])
    const small = at({ annualIncome: 7_000, monthlyDebts: 0, cash: 40_000, reserveMonths: 0 })
    expect(small).toMatchObject({ program: 'conventional', decidedBy: 'cash' })
    expect(small.detail).toMatch(/^You could pay for it without a loan: the price and closing costs use every dollar\. A small loan would cost more to close than it adds\./)
    const typed = at({ annualIncome: 100_000, monthlyDebts: 0, cash: 306_000, reserveMonths: 0, down: dollars(300_000) })
    expect(typed).toMatchObject({ price: 300_000, decidedBy: 'down', detail: 'It pays for all of this home. A pricier one needs a loan, and closing one takes more cash than you have.' })
  })

  it('never says that more down helps when it doesn\'t, or the other way round', () => {
    const seen = { helps: 0, short: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, typedDown, between(0, 5_000), (random, place, down, spare) => {
      // Enough cash for what this buyer could reach with that down payment, and a little to spare.
      const rich = evaluate({ ...random, down, cash: 1e7 }, place, RATES).best
      if (!rich) return
      const s = { ...random, down, cash: rich.position!.cash.total + spare }
      const answer = evaluate(s, place, RATES)
      const said = answer.best && /Putting more down (raises|would take)/.exec(explain(s, place, RATES, answer).detail)?.[1]
      if (!said) return
      const { value, kind } = down as { kind: 'percent' | 'dollars'; value: number }
      const more = (cash: number) => evaluate({ ...s, cash, down: { kind, value: value + (kind === 'percent' ? 1 : 1_000) } }, place, RATES).best?.solution.price ?? 0
      const now = answer.best!.solution.price
      seen[said === 'raises' ? 'helps' : 'short']++
      if (said === 'raises') expect(more(s.cash)).toBeGreaterThan(now)
      else {
        expect(more(s.cash)).toBeLessThanOrEqual(now)
        expect(more(s.cash + 5e6), 'with the cash for it').toBeGreaterThan(now)
      }
    }), runs(4_000))
    expect(Math.min(seen.helps, seen.short)).toBeGreaterThan(5)
  })

  it('tells where loans really stop from where they only start to cost more', () => {
    const rich = { annualIncome: 270_000, cash: 150_000, down: dollars(60_000), program: 'conventional' as const }
    expect(at(rich)).toMatchObject({ price: 915_400, decidedBy: 'loanLimit' })
    expect(at(rich).detail).toBe('Conventional loans here stop at $855,400. Putting more down raises the price.')
    // Brooklyn allows $1,224,750, at a higher rate past the national limit.
    const costly = at({ ...rich, annualIncome: 247_000 }, REAL.brooklyn)
    expect(costly).toMatchObject({ price: 915_400, decidedBy: 'loanLimit' })
    expect(costly.detail).toBe('Conventional loans over $855,400 cost more here, too much for these numbers. Putting more down raises the price.')
    expect(at({ ...rich, annualIncome: 400_000 }, REAL.brooklyn).price).toBeGreaterThan(1_000_000)
    const free = at({ annualIncome: 370_000, cash: 250_000 }, REAL.brooklyn)
    expect(free).toMatchObject({ program: 'fha', decidedBy: 'loanLimit' })
    expect(free.detail).toBe('FHA loans here stop at $1,283,100. Past that size, this loan takes a dollar of cash for every extra dollar of price.')
  })

  it('warns that a raise can close a USDA loan, and by how much', () => {
    const rural = { usdaArea: true, annualIncome: 161_500, cash: 40_000, monthlyDebts: 0 }
    const [now, raised] = [at(rural), at({ ...rural, annualIncome: 162_500 })]
    expect([now.price, now.program, raised.price, raised.program]).toEqual([455_538, 'usda', 338_995, 'fha'])
    expect(now.perThousand.income).toBeCloseTo(raised.price - now.price, -1)
    expect(now.detail).toMatch(/; the next \$1,000 of yearly income lowers this price by about \$116,540, because the USDA loan closes at \$162,100 a year\.$/)
  })

  it('says it only of the next $1,000 where a larger raise makes up for it', () => {
    // This one said "Earning more than $209,340 a year would lower this price by about $927", though $1,300 more already raises it.
    const [first, dc] = [{ annualIncome: 209_000, monthlyDebts: 1_100, cash: 90_000, firstTimeBuyer: true }, placeOf(getArea('fips-11001')!)]
    const [now, soon, later] = [0, 1_000, 10_000].map((more) => at({ ...first, annualIncome: first.annualIncome + more }, dc))
    expect(soon.price).toBeLessThan(now.price)
    expect(later.price).toBeGreaterThan(now.price + 20_000)
    const said = /; the next \$1,000 of yearly income lowers this price by about \$([\d,]+), because the lower tax for first-time buyers ends at \$209,340 a year for one person\.$/.exec(now.detail)
    expect(Math.abs(Number(said![1].replace(',', '')) - (now.price - soon.price))).toBeLessThan(10)
  })

  it('offers cash instead of a loan few lenders make, where that goes nearly as far', () => {
    const saver = { annualIncome: 38_000, monthlyDebts: 0, cash: 700_000 }
    const [now, cash] = [at(saver), at({ ...saver, program: 'cash' })]
    expect(now.price).toBeGreaterThan(cash.price)
    expect(now.cautions).toEqual([`Few lenders make loans under about $50,000. Paying cash works up to ${usd(cash.price)}.`])
    // Here the small loan buys a third more than the savings do on their own.
    const less = { annualIncome: 18_000, monthlyDebts: 0, cash: 110_000 }
    expect(at({ ...less, program: 'cash' }).price).toBeGreaterThan(100_000)
    expect(at(less).cautions).toEqual(['Few lenders make loans under about $50,000.'])
  })

  it('says how far savings go without a loan to someone whose income only carries a cheap home', () => {
    // It said what a $100,000 home "would take" a year, to a buyer who could pay for almost three of them.
    const saver = { annualIncome: 6_000, monthlyDebts: 0, cash: 300_000 }
    const now = at(saver)
    expect(now.price).toBeLessThan(100_000)
    const outright = `Paying cash works up to ${usd(at({ ...saver, program: 'cash' }).price)}.`
    expect(now.cautions).toEqual([outright])
    // With $10,000 set as the down payment, the loan is small enough to say so too. Once is enough.
    const set = at({ ...saver, annualIncome: 12_000, down: { kind: 'dollars', value: 10_000 } })
    expect(set.price).toBeLessThan(100_000)
    expect(set.cautions).toEqual([`Few lenders make loans under about $50,000. ${outright}`])
  })

  it('says when a rural loan depends on how many people live in the home', () => {
    const rural = { usdaArea: true, annualIncome: 150_000, cash: 20_000, monthlyDebts: 0 }
    const now = at(rural)
    expect(now.program).toBe('usda')
    const [, most, loan] = /^In most counties USDA's income limit is \$122,800 a year for one to four people, and \$162,100 for five to eight\. For a smaller household the most is \$([\d,]+), with an? (\w+) loan\.$/.exec(now.cautions.join())!
    const without = at({ ...rural, usdaArea: false })
    expect(without).toMatchObject({ price: Number(most.replace(/,/g, '')), program: loan.toLowerCase() })
    expect(now.named.map(({ program, position }) => ({ price: position.price, program }))).toEqual([{ price: without.price, program: without.program }])
    expect(at({ ...rural, annualIncome: 122_800 })).toMatchObject({ program: 'usda', cautions: [] })
  })

  it('promises a smaller household, or a buyer in another building, only what the numbers give', () => {
    const seen = { now: 0, freely: 0, never: 0, 'home now': 0, 'home freely': 0, 'home never': 0 }
    const kinds = fc.constantFrom({ kind: 'best' }, { kind: 'percent', value: 0 }, { kind: 'percent', value: 2 }, { kind: 'percent', value: 3.5 }, { kind: 'dollars', value: 9_000 }, { kind: 'dollars', value: 30_000 }) as fc.Arbitrary<Scenario['down']>
    fc.assert(fc.property(scenarioArb, placeArb, kinds, fc.boolean(), between(0, 1), between(0.4, 1), (base, place, down, condo, some, share) => {
      const s: Scenario = condo
        ? { ...base, down, homeType: 'condo', usdaArea: false, program: base.va === 'none' ? 'fha' : 'va', annualIncome: 40_000 + some * 100_000, monthlyDebts: base.monthlyDebts / 4, cash: 8_000 + share * some * 60_000 }
        : { ...base, down, homeType: 'house', usdaArea: true, termYears: 30, program: some < 0.5 ? 'usda' : 'best', annualIncome: 122_801 + some * 39_000, monthlyDebts: base.monthlyDebts / 2, cash: 8_000 + share * some * 60_000 }
      const [start, others] = condo ? ['In any other building', ['conventional', 'jumbo']] as const : ['For a smaller household', ['conventional', 'fha', 'va', 'jumbo']] as const
      const said = (cautions: string[]) => cautions.map((c) => c.split(`${start} `)[1]).find(Boolean)
      const check = (text: string | undefined, best: (change: Partial<Scenario>) => number | null, number: RegExp, what: '' | 'home ') => {
        if (!text) return
        const [now, freely] = [best({}), best({ down: { kind: 'best' } })]
        const named = number.exec(text)
        if (text.startsWith('no loan works yet')) { seen[`${what}never`]++; return void expect([now, freely, named]).toEqual([null, null, null]) }
        const other = text.startsWith('no loan works with this down payment. With the best one ')
        expect([now === null, s.down.kind === 'best' && other]).toEqual([other, false])
        expect(parseMoney(named![1])).toBe(Math.round((other ? freely : now)!))
        seen[`${what}${other ? 'freely' : 'now'}`]++
      }
      const answer = evaluate(s, place, RATES)
      const least = (all: number[], pick: (...n: number[]) => number) => (all.length ? pick(...all) : null)
      check(said(explain(s, place, RATES, answer).cautions), (change) => least(others.flatMap((program) => evaluate({ ...s, ...change, program }, place, RATES).best?.price || []), Math.max), /the most is (\$[\d,]+), (?:with an? .+ loan|paid in cash)\.$/, '')
      if (!answer.best) return
      const price = Math.round(answer.best.price * share)
      if (price < 1_000) return
      check(said(homeCautions(s, evaluateHome(s, place, RATES, price), place, RATES)), (change) => least(others.flatMap((program) => {
        const { best } = evaluateHome({ ...s, ...change, program }, place, RATES, price)
        // Whoever can pay for all of a very cheap home gets no loan, also where they ask for one.
        return best?.affordable && best.position!.loan ? [best.position!.monthly.total] : []
      }), Math.min), /loan works, at (\$[\d,]+) a month\.$/, 'home ')
    }), {
      ...runs(500),
      examples: [[
        buyer({ monthlyDebts: 0, creditScore: 559, debtLimitPercent: 50, reserveMonths: 12, ratePercent: 6.677, propertyTaxPercent: 1.66, insurancePerYear: 11_992, pointsPercent: 3.461, hoaPerMonth: 74.0277 }),
        {
          ...PLACE, limits: { baseline: 855_400, conforming: 855_400, fha: 760_000 },
          closing: { settlement: 5_200, settlementRate: 0, transfer: [{ rate: 0.025, exempt: 400_000 }], loan: 0.01591476, loanStep: { from: 516_457, rate: 0.005881351 } },
        },
        { kind: 'percent', value: 0 }, false, 0.9782609, 0.46,
      ]],
    })
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(8)
  })

  it('says what a real first home takes when the price is only a start', () => {
    const now = at({ annualIncome: 45_000, monthlyDebts: 250, cash: 8_000 })
    expect(now).toMatchObject({ price: 11_223, cautions: ['Few lenders make loans under about $50,000.', 'A $100,000 home here would take $16,717 saved.'] })
    expect(at({ annualIncome: 45_000, monthlyDebts: 250, cash: 16_717 }).price).toBeGreaterThanOrEqual(100_000)
    expect(at({ annualIncome: 45_000, monthlyDebts: 250, cash: 16_640 }).price).toBeLessThan(100_000)
    expect(at({}).cautions).toEqual([])
    // With that income it is an FHA loan, for a condo buyer who gets a conventional one today.
    const condo = { annualIncome: 20_000, monthlyDebts: 300, cash: 12_000, creditScore: 740, reserveMonths: 0, debtLimitPercent: 41, homeType: 'condo', hoaPerMonth: 100 } as const
    expect(at(condo, REAL.us)).toMatchObject({ program: 'conventional', cautions: [
      'Few lenders make loans under about $50,000.', 'A $100,000 home here would take $35,723 a year, or $85,913 saved.',
      'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.',
    ] })
  })

  it('says how far a condo buyer gets if the building is not approved', () => {
    const condo = { annualIncome: 95_000, cash: 30_000, creditScore: 680, homeType: 'condo' as const, hoaPerMonth: 350 }
    const now = at(condo, REAL.miamiDade)
    expect(now).toMatchObject({ price: 201_727, program: 'fha' })
    expect(now.cautions).toEqual(['FHA only lends on condos in a building HUD has approved, or with approval for the single unit. In any other building the most is $177,356, with a conventional loan.'])
    expect(at({ ...condo, program: 'conventional' }, REAL.miamiDade).price).toBe(177_356)
    expect(at({ ...condo, homeType: 'house' }, REAL.miamiDade).cautions).toEqual([])
    // It named a conventional loan for a price that this buyer only reaches without any.
    const saver = { annualIncome: 60_000, monthlyDebts: 0, cash: 1_500_000, va: 'first', homeType: 'condo', down: { kind: 'dollars', value: 0 } } as const
    expect(at(saver).cautions).toEqual([expect.stringMatching(/ In any other building no loan works with this down payment\. With the best one the most is \$[\d,]+, paid in cash\.$/)])
    // With this score that price goes by the FHA loan's rules. No FHA loan is taken, so the building needs no approval.
    const family = { usdaArea: true, annualIncome: 130_000, monthlyDebts: 2_500, cash: 2_000_000, creditScore: 560, homeType: 'condo', down: { kind: 'dollars', value: 0 } } as const
    expect(at(family)).toMatchObject({ program: 'usda', cautions: [expect.stringMatching(/ For a smaller household no loan works with this down payment\. With the best one the most is \$[\d,]+, paid in cash\.$/)] })
  })
})

describe('the notes beside the chart', () => {
  /** The same two lines the chart draws. */
  const lines = (s: Scenario, place: Place) => {
    const at = spotFinder(s, place, RATES)
    const [maxIncome, maxCash] = [axisMax(s.annualIncome, 1.75, 60_000), axisMax(s.cash, 2, 40_000)]
    const ceilings = incomeCeilings(s, place)
    const front = walk((v) => at(v)(s.cash), 0, maxIncome, 24, maxIncome / 4000, ceilings.map((c) => c.line))
    const side = walk(at(s.annualIncome), 0, maxCash, 24, maxCash / 4000)
    return { notes: insights(front, side, s.cash, ceilings), start: side.find((r) => r.spot.price > 0)?.from ?? 0, maxIncome, maxCash, price: (income: number, cash: number) => at(income)(cash).price }
  }
  const saving = (who: Partial<Scenario>, place: Place = REAL.travis) => lines(buyer(who), place).notes.find((n) => n.includes('saved'))
  const CLAIM = /^(Up to|Until|Between|From) \$([\d,]+)(?: (?:and|to) \$([\d,]+))?(?: is saved| saved)?, each dollar(?: saved)? adds about (\$[\d.]+|\d+ cents) of price\. (?:After that|From there to \$([\d,]+)), (nothing|about \$[\d.]+|about \d+ cents)\.$/
  const amount = (text: string) => (text === 'nothing' ? 0 : text.endsWith('cents') ? Number(text.replace(/\D/g, '')) / 100 : Number(text.replace(/[^\d.]/g, '')))

  it('names the stretch each figure belongs to', () => {
    // This one said "until $289,000 is saved, each dollar adds about $4", when all of that saving adds $1.51 a dollar.
    expect(saving({ annualIncome: 260_000, cash: 200_000 }, REAL.us)).toBe('Between $272,000 and $287,000 saved, each dollar adds about $4 of price. After that, about 90 cents.')
    expect(saving({}, REAL.us)).toBe('From $8,000 to $38,000, each dollar saved adds about $11 of price. After that, about $1.05.')
    expect(saving({ annualIncome: 200_000, cash: 120_000, down: share(20) })).toBe('Until $205,000 is saved, each dollar adds about $4 of price. After that, nothing.')
    // A retiree: taxes and insurance reach the monthly limit, and from there more savings can't help.
    expect(saving({ annualIncome: 30_000, monthlyDebts: 0, cash: 600_000 })).toMatch(/After that, nothing\.$/)
  })
  it('speaks of the next bend ahead, and only of what is still to come', () => {
    // There is a second climb from $74,000 to $89,000. The first one ends sooner, so that is the news.
    expect(saving({ annualIncome: 220_000 })).toBe('Until $65,000 is saved, each dollar adds about $10 of price. From there to $74,000, about $1.')
    // The whole stretch averages $2.50, but this buyer already has the flat part of it. Said to the nearest quarter.
    const s = { annualIncome: 199_000, cash: 69_000, creditScore: 640 }
    expect(saving(s)).toBe('Until $78,000 is saved, each dollar adds about $3 of price. After that, about 95 cents.')
    const { price } = lines(buyer(s), REAL.travis)
    expect(Math.abs((price(199_000, 78_000) - price(199_000, 69_000)) / 9_000 - 3)).toBeLessThan(0.125)
    expect((price(199_000, 78_000) - price(199_000, 66_000)) / 12_000).toBeCloseTo(2.5, 1)
    // A steep stretch too short to see on this chart isn't averaged into the flat one after it.
    expect(saving({ annualIncome: 60_000, cash: 350_000, creditScore: 660, program: 'conventional' })).toBeUndefined()
  })
  it('doesn\'t say "only more cash helps" while the price is just holding at 20% down', () => {
    const { notes, price, maxIncome } = lines(buyer({ cash: 200_000, creditScore: 680 }), REAL.travis)
    expect(notes.filter((n) => n.startsWith('Past'))).toEqual([])
    expect([price(maxIncome - 1_000, 200_000), price(maxIncome, 200_000)]).toEqual([expect.closeTo(price(maxIncome, 200_000), 0), expect.any(Number)])
    expect(price(maxIncome * 2, 200_000)).toBeGreaterThan(price(maxIncome, 200_000) + 50_000)
  })
  it('follows a whole climb that happens between two samples', () => {
    // $18,000 saved on an axis that reaches $800,000 of income: all 13 bends lie within $14,000 of each other.
    const s = buyer({ annualIncome: 362_000, monthlyDebts: 3_000, cash: 18_000, debtLimitPercent: 28, reserveMonths: 11, propertyTaxPercent: 1.1, insurancePerYear: 11_800, closingPercent: 4 })
    const { notes, price } = lines(s, REAL.travis)
    const past = amount(/^Past \$([\d,]+) of income/.exec(notes[0])![1])
    expect(price(past + 1_000, s.cash)).toBeCloseTo(price(800_000, s.cash), 0)
    expect(price(past - 1_500, s.cash)).toBeLessThan(price(800_000, s.cash) - 500)
  })
  it('says where a loan or a lower tax ends with a higher income, and that the price drops there', () => {
    const income = (who: Partial<Scenario>, place: Place) => lines(buyer(who), place).notes[0]
    // This one said "Past $162,000 of income, only more cash helps". More income stops helping long before, and there it costs a third of the price.
    expect(income({ annualIncome: 110_000, monthlyDebts: 0, cash: 15_000, usdaArea: true }, REAL.us)).toMatch(/^Past \$\d\d,000 of income, only more cash helps\. Past \$162,100, the USDA loan closes and the price drops\.$/)
    // Here the raise helps right up to the line, and what is left after it depends on cash.
    expect(income({ annualIncome: 155_000, monthlyDebts: 0, cash: 40_000, usdaArea: true }, REAL.travis)).toBe('Past $162,100 of income, the USDA loan closes and the price drops. After that, only more cash helps.')
    expect(income({ annualIncome: 150_000, monthlyDebts: 0, cash: 60_000, firstTimeBuyer: true }, placeOf(getArea('fips-11001')!))).toMatch(/Past \$209,340(?: of income)?, the lower tax for first-time buyers ends and the price drops\./)
    // With $53,000 saved the USDA loan only wins in the last few thousand dollars before its line, between two samples of a wide axis.
    const peak = { annualIncome: 244_000, monthlyDebts: 0, cash: 52_784, creditScore: 759, firstTimeBuyer: true, usdaArea: true, debtLimitPercent: 43, reserveMonths: 8, ratePercent: 6.171, insurancePerYear: 11_993, propertyTaxPercent: 0.136, closingPercent: 2.687, hoaPerMonth: 374 }
    expect(income(peak, REAL.travis)).toBe('Past $162,100 of income, the USDA loan closes and the price drops. After that, only more cash helps.')
    // Someone it doesn't concern doesn't hear of it.
    expect(income({ annualIncome: 155_000, monthlyDebts: 0, cash: 40_000 }, REAL.travis)).not.toMatch(/USDA/)
    // A tax break that ends $460 before the USDA loan would. A VA loan goes further here, so only the tax makes the price drop.
    const both = { ...REAL.travis, closing: { ...REAL.travis.closing, transfer: [{ rate: 0.012, exempt: 0 }], firstTime: { income: 161_640, transfer: [{ rate: 0.002, exempt: 0 }] } } }
    const veteran = { annualIncome: 155_000, monthlyDebts: 0, cash: 30_000, creditScore: 620, firstTimeBuyer: true, va: 'first', usdaArea: true } as const
    expect(income(veteran, both)).toMatch(/Past \$161,640(?: of income)?, the lower tax for first-time buyers ends and the price drops\./)
  })
  it('agrees with the solver, for any buyer', () => {
    let [saved, earned, dropped] = [0, 0, 0]
    // The price drops at an income ceiling mostly for people without much cash.
    const cashArb = fc.oneof(between(1_000, 600_000), { weight: 2, arbitrary: between(1_000, 60_000) })
    fc.assert(fc.property(scenarioArb, placeArb, between(20_000, 500_000), cashArb, (random, place, annualIncome, cash) => {
      const s = { ...random, annualIncome, cash }
      const { notes, start, maxIncome, maxCash, price } = lines(s, place)
      const about = notes.filter((n) => n.startsWith('Past')).join(' ')
      const DROP = /Past \$([\d,]+)(?: of income)?, the (?:USDA loan closes|lower tax for first-time buyers ends) and the price drops\./
      const drop = DROP.exec(about)
      const line = drop ? amount(drop[1]) : Infinity
      if (drop) {
        dropped++
        expect(price(line + 1, cash), about).toBeLessThan(price(line, cash) - 1_000)
      }
      const past = /^Past \$([\d,]+) of income, only more cash helps\.$/.exec(about.replace(DROP, '').trim())
      const alone = past ? amount(past[1]) : /After that, only more cash helps\./.test(about) ? line : null
      if (alone !== null) {
        earned++
        // From there on no raise gets any further, also not in steps.
        const from = price(alone + 1_000, cash)
        for (let i = 1; i <= 8; i++) expect(price(alone + 1_000 + ((maxIncome - alone - 1_000) * i) / 8, cash) - from, about).toBeLessThan(1)
      }
      expect(about.replace(DROP, '').replace(/^\s*(Past \$[\d,]+ of income, only more cash helps\.|After that, only more cash helps\.)?\s*$/, '')).toBe('')
      for (const note of notes) {
        if (note.startsWith('Past')) continue
        const claim = CLAIM.exec(note)
        expect(claim, note).not.toBeNull()
        const [, how, a, b, before, until, after] = claim!
        const [from, to] = b ? [amount(a), amount(b)] : [how === 'Until' ? cash : start, amount(a)]
        const end = until ? amount(until) : maxCash
        // The ends are found to within a 4,000th of the axis and rounded to $1,000, so the figure has to hold for some stretch whose ends round to these. Where the price
        // climbs $27 for a dollar, ends that are $50 off already say something else, so it looks closer if it has to.
        const holds = (x: number, y: number, said: number) => {
          const range = (step: number) => {
            const wide = 500 + maxCash / 4_000
            const ends = (n: number) => Array.from({ length: Math.ceil((2 * wide) / step) + 1 }, (_, i) => Math.min(n + wide, n - wide + i * step)).map((c) => [c, price(annualIncome, c)])
            const last = ends(y)
            const per = ends(x).flatMap(([c, p]) => last.map(([d, q]) => (q - p) / (d - c)))
            return [per.reduce((a, b) => Math.min(a, b)) * 0.95 - 0.03, per.reduce((a, b) => Math.max(a, b)) * 1.05 + 0.03]
          }
          expect([100, 10].some((step) => { const [least, most] = range(step); return said > least && said < most }), `${note} ${said} is not within ${range(10)}`).toBe(true)
        }
        holds(from, to, amount(before))
        holds(to, end, amount(after))
        saved++
      }
    }), runs(1_000))
    expect(Math.min(saved, earned)).toBeGreaterThan(200)
    expect(dropped).toBeGreaterThan(10)
  })
})

describe('a tax on the whole price', () => {
  const without = (place: Place): Place => ({ ...place, closing: { ...place.closing, steps: undefined } })
  const closing = (place: Place, price: number, program: Scenario['program'] = 'cash') =>
    evaluateHome(buyer({ annualIncome: 5e6, cash: 5e7, program, down: { kind: 'best' } }), place, RATES, price).best!.position!.cash.closing

  it('charges what DC\'s code says', () => {
    // 1.1% below $400,000, and 1.45% of the whole price from there.
    const dc = placeOf(getArea('fips-11001')!)
    expect(dc.closing.transfer).toEqual([{ rate: 0.011, exempt: 0 }])
    for (const [price, tax] of [[399_999, 0], [400_000, 1_400], [900_000, 3_150]]) expect(closing(dc, price) - closing(without(dc), price), `${price}`).toBeCloseTo(tax, 1)
    const held = at({ annualIncome: 150_000, monthlyDebts: 0, cash: 47_000 }, dc)
    expect(held).toMatchObject({ price: 399_999, title: 'Holding just under $400,000' })
    expect(held.detail).toBe('Homes at $400,000 or more bring a higher tax on the whole price here, which adds $1,400 to the cash you need.')
  })

  it('charges what New York and New York City publish', () => {
    // Worked out by hand from TSB-M-19(1)R: 1% from $1 million, and in New York City a further 0.25% from $2 million up to 2.9% from $25 million.
    const city = [[999_999, 0], [1_000_000, 10_000], [1_999_999, 20_000], [3_500_000, 52_500], [7_000_000, 157_500], [30_000_000, 1_170_000]]
    for (const [price, tax] of city) for (const place of [REAL.brooklyn, REAL.manhattan]) expect(closing(place, price) - closing(without(place), price), `${price}`).toBeCloseTo(tax, 1)
    const upstate = { ...REAL.brooklyn, closing: { ...REAL.brooklyn.closing, steps: closingOf({ fips: '36063', state: 'NY' }).steps } }
    expect(closing(upstate, 7_000_000) - closing(without(upstate), 7_000_000)).toBeCloseTo(70_000, 2)
    // The whole bill on a $1,200,000 home with an FHA loan of $726,200, item by item: title and recording fees, the tax on the price and the
    // one on the mortgage (1.925% here, also on the FHA fee added to it), the lender, a year of insurance and two months more, and four of property tax.
    const { premium, value } = REAL.brooklyn.insurance
    const insurance = premium * (0.62 + (0.28 * 1_200_000) / value)
    const mortgage = 726_200 * 1.0175
    expect(closing(REAL.brooklyn, 1_200_000, 'best')).toBeCloseTo(2_910 + 0.0033 * 726_200 + 12_000 + 0.01925 * mortgage + 1_700 + 0.0007 * 726_200 + insurance * (14 / 12) + (0.007052 * 1_200_000) / 3, 2)
  })

  it('stops a buyer just under a line that isn\'t worth crossing, and says so', () => {
    const now = at({ annualIncome: 190_000, cash: 420_000 }, REAL.brooklyn)
    expect(now).toMatchObject({ price: 999_999, decidedBy: 'cash', title: 'Holding just under $1,000,000' })
    // Buyers in New York pay no tax on a cheaper home, so this one is new. It said "a higher tax", because title fees counted as one.
    expect(now.detail).toBe('Homes at $1,000,000 or more bring a tax on the whole price here, which adds $10,000 to the cash you need.')
    const taxed = { ...REAL.brooklyn, closing: { ...REAL.brooklyn.closing, transfer: [{ rate: 0.0017, exempt: 0 }] } }
    expect(at({ annualIncome: 190_000, cash: 422_000 }, taxed)).toMatchObject({
      price: 999_999, detail: 'Homes at $1,000,000 or more bring a higher tax on the whole price here, which adds $10,000 to the cash you need.',
    })
    expect(at({ annualIncome: 190_000, cash: 420_000 }, without(REAL.brooklyn)).price).toBeGreaterThan(1_000_000)
  })
  it.each([
    // New York City: 1.25% of the whole price from $2,000,000 on instead of 1%.
    ['manhattan-ny', { annualIncome: 3_000_000 }, 1_999_999, 'Holding just under $2,000,000', 'Homes at $2,000,000 or more bring a higher tax on the whole price here, which adds $5,000 to the cash you need.'],
    // Washington, DC: first-time buyers pay half of 1.45% up to $794,000, and all of it above.
    ['district-of-columbia-dc', { annualIncome: 205_000, firstTimeBuyer: true, debtLimitPercent: 50 }, 794_000, 'Holding at $794,000', 'Homes over $794,000 lose the lower tax for first-time buyers here, which adds $5,757 to the cash you need.'],
  ])('says what crossing the line costs in %s', (id, who, price, title, detail) => {
    const place = placeOf(getArea(id)!)
    const s = buyer({ monthlyDebts: 0, cash: 1e7, ...who })
    // Enough cash for the last price before the line, and half of the tax.
    const least = Math.min(...evaluateHome(s, place, RATES, price).offers.map((o) => o.needs.cash ?? Infinity))
    const now = at({ ...s, cash: least + 2_500 }, place)
    expect(now).toMatchObject({ price, decidedBy: 'cash', title, detail })
  })
  it('names the tax, not the lender, where a larger loan is taxed at a higher rate', () => {
    // New York City taxes a mortgage of $500,000 or more at 1.925% instead of 1.8%: $625 more.
    const place = placeOf(getArea('brooklyn-ny')!)
    const s = buyer({ annualIncome: 400_000, monthlyDebts: 0, program: 'conventional', cash: 1e6 })
    const home = evaluateHome({ ...s, down: dollars(26_316) }, place, RATES, 526_315)
    expect(home.best!.position!.loan).toBeCloseTo(499_999, 0)
    const held = { ...s, cash: home.best!.position!.cash.total + 300 }
    const answer = evaluate(held, place, RATES)
    expect(answer.best!.solution).toMatchObject({ loan: expect.closeTo(500_000, 1), binding: expect.arrayContaining(['loanStep']) })
    expect(at(held, place)).toMatchObject({
      decidedBy: 'cash', title: 'Holding just under a $500,000 loan',
      detail: 'The tax on the mortgage is higher here for loans of $500,000 or more, which adds $625 to the cash you need.',
    })
  })
  it('counts a fee that is added to the loan, which takes it over that line sooner', () => {
    // $491,399 borrowed with FHA is a mortgage of $499,999.
    const place = placeOf(getArea('brooklyn-ny')!)
    const s = buyer({ annualIncome: 400_000, monthlyDebts: 0, program: 'fha', cash: 1e6 })
    const home = evaluateHome({ ...s, down: dollars(17_824) }, place, RATES, 509_223)
    expect(home.best!.position!.balance).toBeCloseTo(499_998, -1)
    const now = at({ ...s, cash: home.best!.position!.cash.total + 300 }, place)
    expect(now).toMatchObject({
      decidedBy: 'cash', title: 'Holding just under a $500,000 loan',
      detail: 'That counts the fee of $8,600 added to the balance. The tax on the mortgage is higher here for loans of $500,000 or more, which adds $625 to the cash you need.',
    })
    // Without its fee, the loan would seem to have room.
    expect(evaluate({ ...s, cash: home.best!.position!.cash.total + 300 }, place, RATES).best!.position!.loan).toBeCloseTo(491_400, -1)
  })
  it.each([
    [{ kind: 'percent', value: 20 }], [{ kind: 'percent', value: 35 }], [{ kind: 'dollars', value: 250_000 }],
  ] as const)('stops there for a typed down payment too: %o', (down) => {
    let [last, held] = [0, 0]
    for (let cash = 260_000; cash <= 600_000; cash += 2_000) {
      const { price } = at({ annualIncome: 400_000, monthlyDebts: 0, cash, down }, REAL.brooklyn)
      expect(price, `with ${cash}`).toBeGreaterThanOrEqual(last)
      if (price === 999_999) held++
      last = price
    }
    // $10,000 of tax takes at least that much more cash.
    expect(held).toBeGreaterThanOrEqual(5)
    expect(last).toBeGreaterThan(1_000_000)
  })

  it('counts it in the home check', () => {
    // $244,596 down on $1,100,000: enough without the $11,000 tax, $9,365 short with it.
    const s = buyer({ annualIncome: 400_000, cash: 277_000, reserveMonths: 0, down: share(22.236) })
    const [taxed, plain] = [REAL.brooklyn, without(REAL.brooklyn)].map((place) => evaluateHome(s, place, RATES, 1_100_000).best!)
    expect([taxed.affordable, plain.affordable]).toEqual([false, true])
    expect(taxed.checks.find((c) => c.rule === 'cash')!.over).toBeCloseTo(9_364.79, 1)
  })
})

describe('two loans that reach about as far', () => {
  const call = (who: Partial<Scenario>, place = REAL.travis) => closeCall(evaluate(buyer(who), place, RATES), buyer(who).termYears)
  it('says how long the insurance on each one lasts', () => {
    // By FHA's rule: 11 years with 10% down or more, and as long as the loan with less.
    const saved = { annualIncome: 150_000, cash: 90_000, creditScore: 700 }
    expect(call(saved)).toBe('A conventional loan reaches $497,295, nearly as much. FHA insurance lasts 11 years; conventional insurance ends when you own about 20% of the home.')
    expect(evaluate(buyer(saved), REAL.travis, RATES).best!.solution.ltv).toBeLessThan(0.9)
    expect(call({ creditScore: 700 }, REAL.us)).toMatch(/^A conventional loan reaches \$358,113, nearly as much\. FHA insurance lasts as long as the loan;/)
    expect(evaluate(buyer({ creditScore: 700 }), REAL.us, RATES).best!.solution.ltv).toBeGreaterThan(0.9)
  })
  it('knows when the loan ends before the insurance would', () => {
    // FHA insurance lasts 11 years at the least, and this loan 10.
    const who = { annualIncome: 160_000, monthlyDebts: 0, cash: 80_000, creditScore: 700 }
    const boise = placeOf(getArea('boise-id')!)
    const mi = evaluate(buyer({ ...who, termYears: 10 }), boise, RATES).best!.position!.mi!
    expect(mi.end).toEqual({ kind: 'months', months: 132 })
    expect(closeCall(evaluate(buyer({ ...who, termYears: 10 }), boise, RATES), 10)).toMatch(/FHA insurance lasts as long as the loan;/)
    expect(([10, 15, 30] as const).map((years) => insuranceLasts(mi, years))).toEqual(['as long as the loan', '11 years', '11 years'])
  })
  it('knows a conventional loan that needs no insurance at all', () => {
    const who = { annualIncome: 75_000, monthlyDebts: 0, cash: 129_000, creditScore: 600, debtLimitPercent: 43 }
    expect(closeCall(evaluate(buyer(who), placeOf(getArea('fips-24031')!), RATES), 30)).toMatch(/^A conventional loan reaches \$[\d,]+, nearly as much\. FHA insurance lasts 11 years; that loan needs none\.$/)
  })
  it('says that FHA is close when a conventional loan wins by our own estimate of its insurance', () => {
    expect(call({}, REAL.us)).toBe('An FHA loan reaches $362,664, nearly as much, and could reach further if mortgage insurance on the conventional loan costs you clearly more than our estimate of $88 a month.')
    // A better score puts more than 2% between them, and with 20% down there is no insurance to be wrong about.
    for (const change of [{ creditScore: 780 }, { creditScore: 620, annualIncome: 90_000, cash: 100_000 }]) {
      expect(evaluate(buyer(change), REAL.us, RATES).best!.program).toBe('conventional')
      expect(call(change, REAL.us)).toBeNull()
    }
  })
  it('says so where cash decides only if dearer insurance would take enough of that cash in reserves', () => {
    // With little saved and six months in reserve, it does.
    const saver = { annualIncome: 100_000, monthlyDebts: 500, cash: 25_000, creditScore: 620, firstTimeBuyer: true }
    expect(evaluate(buyer(saver), REAL.us, RATES).decidedBy).toBe('cash')
    expect(call(saver, REAL.us)).toMatch(/^An FHA loan reaches \$200,293, nearly as much, and could reach further if .+ our estimate of \$207 a month\.$/)
    // Without reserves, a price stays the same whatever the insurance costs. So does one where a jump in the tax holds both loans.
    const bare = { annualIncome: 160_000, monthlyDebts: 0, cash: 45_000, creditScore: 720, down: share(10), reserveMonths: 0 }
    const held = { annualIncome: 415_000, monthlyDebts: 500, cash: 100_000, creditScore: 780, down: share(5), reserveMonths: 2 }
    for (const [who, place] of [[bare, REAL.us], [held, REAL.brooklyn]] as const) {
      const { best, offers, decidedBy } = evaluate(buyer(who), place, RATES)
      expect([best!.program, decidedBy, best!.position!.mi === null]).toEqual(['conventional', 'cash', false])
      const fha = offers.find((o) => o.program === 'fha')!
      expect(fha.price).toBeGreaterThan(best!.price * 0.98)
      if (who === held) expect([best!.price, fha.price]).toEqual([999_999, 999_999])
      expect(twiceAsDear(() => evaluate(buyer(who), place, RATES)).best).toMatchObject({ program: 'conventional', price: best!.price })
      expect(call(who, place)).toBeNull()
    }

    const seen = { said: 0, quiet: 0 }
    for (const place of [REAL.us, REAL.cook]) for (const annualIncome of [70_000, 160_000]) for (const cash of [12_000, 25_000, 40_000]) for (const creditScore of [600, 640, 680, 720]) for (const reserveMonths of [0, 2, 6]) for (const down of [undefined, share(5), share(10)]) {
      const s = buyer({ annualIncome, cash, creditScore, reserveMonths, ...(down && { down }) })
      const answer = evaluate(s, place, RATES)
      if (answer.decidedBy !== 'cash' || answer.best?.program !== 'conventional') continue
      if (!closeCall(answer, 30)) { seen.quiet++; continue }
      seen.said++
      const dearer = twiceAsDear(() => evaluate(s, place, RATES)).best
      expect(dearer!.program, `${annualIncome}, ${cash}, ${creditScore}, ${reserveMonths} months, ${JSON.stringify(down)}`).toBe('fha')
    }
    expect(Math.min(seen.said, seen.quiet), JSON.stringify(seen)).toBeGreaterThan(20)
  })
  it('never calls a loan close behind that is ahead, when someone asks for the other one', () => {
    let ahead = 0
    for (const [program, rival] of [['conventional', 'fha'], ['fha', 'conventional']] as const) for (const creditScore of [640, 700, 740, 790]) {
      const { best, offers } = evaluate(buyer({ program, creditScore }), REAL.us, RATES)
      if (offers.find((o) => o.program === rival)!.price <= best!.price) continue
      ahead++
      expect(call({ program, creditScore }, REAL.us), `${program}, score ${creditScore}`).toBeNull()
    }
    expect(ahead).toBeGreaterThan(2)
  })
  it('stays quiet when an FHA buyer has saved enough to need no loan', () => {
    const who = { program: 'fha', annualIncome: 35_000, monthlyDebts: 0, cash: 800_000 } as const
    const { best, offers } = evaluate(buyer(who), REAL.travis, RATES)
    expect(best).toMatchObject({ program: 'fha', position: { loan: 0, mi: null } })
    expect(offers.find((o) => o.program === 'conventional')!.price).toBeGreaterThan(best!.price * 0.97)
    expect(call(who)).toBeNull()
  })
  it('stays quiet when they are far apart, or when it isn\'t between those two', () => {
    expect(call({ cash: 20_000 })).toBeNull()
    expect(call({ annualIncome: 400_000, cash: 700_000 })).toBeNull()
  })
})

describe('the changes on offer', () => {
  it('come with what the loan behind them depends on, once, and only where they raise the price with one', () => {
    const s = buyer({ homeType: 'condo', hoaPerMonth: 200 })
    const at = evaluate({ ...s, program: 'fha' }, REAL.travis, RATES).best!
    const move = (change: Partial<Lever> = {}): Lever => ({ id: 'cash', label: 'Save $10,000 more', change: () => ({}), price: at.price, gain: 1_000, at, ...change })
    const note = leverAsides(s, [move(), move()], [])
    expect(note).toEqual([expect.stringMatching(/^FHA only lends on condos in a building HUD has approved/)])
    expect(leverAsides(s, [move()], note)).toEqual([])
    const without = [{ gain: 0 }, { gain: 0, at: null }, { because: 'In most counties, USDA loans at that income are only for households of five or more.' }, { at: { ...at, position: { ...at.position!, loan: 0 } } }]
    for (const change of without) expect(leverAsides(s, [move(change)], []), JSON.stringify(change).slice(0, 60)).toEqual([])
  })
  it('uses the market\'s rate for a longer loan, not the one typed for the shorter loan', () => {
    const s = buyer({ termYears: 15, ratePercent: 5.5, cash: 90_000 })
    const longer = rankLevers(s, REAL.travis, RATES).find((l) => l.id === 'term')!
    expect(longer.label).toBe('Switch to a 30-year loan')
    expect(longer.change(s)).toEqual({ termYears: 30, ratePercent: null })
    expect(longer.price).toBe(evaluate({ ...s, termYears: 30, ratePercent: null }, REAL.travis, RATES).best!.price)
    expect(longer.price).not.toBe(evaluate({ ...s, termYears: 30 }, REAL.travis, RATES).best!.price)
  })
  it('counts a loss as a loss', () => {
    const levers = rankLevers(buyer({ usdaArea: true, annualIncome: 161_500, cash: 40_000, monthlyDebts: 0 }), REAL.travis, RATES)
    expect(levers.find((l) => l.id === 'income')!.gain).toBe(338_995 - 455_538)
    expect(levers.at(-1)!.id).toBe('income')
  })
  it('leaves out a change that would only make things worse', () => {
    // "Let the best down payment be chosen: −$196,622": the loan they asked for is closed, so only paying for all of it works.
    const s = buyer({ program: 'jumbo', creditScore: 640, annualIncome: 44_000, cash: 204_000, monthlyDebts: 0, down: { kind: 'percent', value: 100 } })
    expect(evaluate(s, REAL.travis, RATES).best!.price).toBeGreaterThan(150_000)
    expect(evaluate({ ...s, down: { kind: 'best' } }, REAL.travis, RATES).best?.price ?? 0).toBe(0)
    expect(rankLevers(s, REAL.travis, RATES).map((l) => l.id)).toEqual(expect.arrayContaining(['cash', 'income']))
    expect(rankLevers(s, REAL.travis, RATES).map((l) => l.id)).not.toContain('down')
  })
  it('says why earning more can lower a price', () => {
    const income = (who: Partial<Scenario>, place: Place) => rankLevers(buyer(who), place, RATES).find((l) => l.id === 'income')!
    // The next $1,000 still helps here, so only this list shows the drop. It used to give no reason for it.
    const rural = { usdaArea: true, annualIncome: 155_000, cash: 40_000, monthlyDebts: 0 }
    expect(at(rural).perThousand.income).toBeGreaterThan(0)
    expect(income(rural, REAL.travis)).toMatchObject({ because: 'USDA loans stop at an income of $162,100.', gain: expect.any(Number) })
    expect(income(rural, REAL.travis).gain).toBeLessThan(-50_000)
    const newcomer = { firstTimeBuyer: true, annualIncome: 205_000, cash: 45_000, monthlyDebts: 0 }
    expect(income(newcomer, placeOf(getArea('fips-11001')!)).because).toBe('The lower tax for first-time buyers here stops at an income of $209,340.')
    expect(income({ ...rural, annualIncome: 140_000 }, REAL.travis).because).toBeUndefined()
  })
})

describe('why a loan type reaches no price', () => {
  const problems = (who: Partial<Scenario>, place = REAL.travis) => Object.fromEntries(evaluate(buyer(who), place, RATES).offers.map((o) => [o.program, o.problem]))

  it('names the reason, one per loan', () => {
    expect(problems({ down: share(3.5) })).toMatchObject({ conventional: 'Needs at least 5% down.', fha: null, jumbo: 'Needs at least 20% down.', cash: null })
    expect(problems({ annualIncome: 200_000 }).jumbo).toBe('Starts above $855,400, a larger loan than these numbers support.')
    expect(problems({ cash: 1_000 }).cash).toBe('Closing costs and reserves take more cash than there is.')
    expect(problems({ creditScore: 590 }).conventional).toMatch(/600/)
  })
  it('is there for every loan without a price, and for no other', () => {
    fc.assert(fc.property(scenarioArb, placeArb, between(0.2, 1), (s, place, u) => {
      for (const o of evaluate({ ...s, annualIncome: s.annualIncome * u }, place, RATES).offers) {
        expect(o.problem === null, `${o.program} at ${usd(o.price)}`).toBe(o.price > 0)
        if (o.problem) expect(o.problem).toMatch(/^[A-Z].*\.$/)
      }
    }), runs(1_000))
  })
})
