import fc from 'fast-check'
import { createElement, Fragment, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NightMapChart } from '@/components/charts/NightMapChart'
import { RoofChart } from '@/components/charts/RoofChart'
import { axisMax } from '@/components/charts/scale'
import { Street } from '@/components/charts/Street'
import { About } from '@/components/calculator/About'
import { Bill } from '@/components/calculator/Bill'
import { Details } from '@/components/calculator/Details'
import { Headline } from '@/components/calculator/Headline'
import { History } from '@/components/calculator/History'
import { HomeCheck } from '@/components/calculator/HomeCheck'
import { Loans } from '@/components/calculator/Loans'
import { Moves } from '@/components/calculator/Moves'
import { View } from '@/mcp/view/View'
import { useAnswer, type Numbers } from '@/components/calculator/use-answer'
import {
  DEFAULT_SCENARIO, evaluate, evaluateHome, explain, INSURANCE_INDEX, lenderMightApprove, placeOf, rankLevers, shiftMarket, waysToReach, type Area, type Place, type ProgramId, type RatesByTerm, type Scenario,
} from '@/engine'
import type { Market } from '@/server/market'
import { getArea, STATES } from '@/server/places'
import { between } from './helpers/numbers'
import { buyer, RATES, scenarioArb } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

/** The parts of the page and of the chat view, drawn by the server the way a browser draws them first. */

const market = { weekOf: '2026-12-21', byTerm: RATES, insuranceIndex: INSURANCE_INDEX.latest.value }
const nothing = () => {}

function Page({ now, charts }: { now: Numbers; charts: boolean }): ReactNode {
  const { rates, place, answer, words, price, later, laterPlace, laterAnswer, laterPrice, levers, billed } = useAnswer(now, market)
  const { scenario, area, homePrice, extra, rise } = later
  const { termYears } = scenario
  return createElement(Fragment, null,
    createElement(Headline, { scenario, answer, words, where: area.label, onChange: nothing }),
    createElement(Moves, { levers, scenario, said: words.cautions, onApply: nothing }),
    createElement(Details, { scenario, area, market, best: answer.best, onChange: nothing }),
    createElement(HomeCheck, { scenario, area, place: laterPlace, rates, price: homePrice, onPrice: nothing, onApply: nothing }),
    createElement(Loans, { answer: laterAnswer, scenario, onChoose: nothing }),
    createElement(Street, { area, price: laterPrice }),
    billed?.position && createElement(Bill, { position: billed.position, loanName: billed.name, termYears, extra, rise, onChange: nothing }),
    billed?.position && laterPrice > 0 && createElement(History, { scenario, place: laterPlace, rates, answer: laterAnswer }),
    charts && createElement(RoofChart, { scenario, place, rates, price, homePrice, onMove: nothing }),
    charts && createElement(NightMapChart, { scenario, rates, insuranceIndex: market.insuranceIndex, fips: area.fips, states: STATES, onPick: nothing }))
}

const wordsOf = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
/** What a slip in the math or a missing value looks like on a screen, or in a drawing. */
const slips = (html: string) => [
  ...(wordsOf(html).match(/.{0,40}(\bNaN\b|\bInfinity\b|\bundefined\b|\bnull\b|\[object|\$-|-\$|\$ |%%).{0,40}/g) ?? []),
  ...(html.match(/\s[a-z-]+="[^"]*(NaN|Infinity|undefined)[^"]*"/gi) ?? []).map((a) => a.slice(0, 120)),
]

/** Whatever a chart draws far outside its own frame, over the rest of the page. */
const strays = (html: string) => [...html.matchAll(/<svg[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"[\s\S]*?<\/svg>/g)].flatMap(([svg, width, height]) =>
  [...svg.matchAll(/\s(d|x1|x2|y1|y2|transform)="([^"]*)"/g)].filter(([, , value]) =>
    (value.match(/-?\d+(\.\d+)?(e[+-]?\d+)?/g) ?? []).some((n) => Number(n) < -100 || Number(n) > Math.max(Number(width), Number(height)) + 100)).map((m) => m[0].slice(0, 120)))

const PROGRAMS: (ProgramId | 'best')[] = ['best', 'conventional', 'fha', 'va', 'usda', 'jumbo', 'cash']
const PLACES = ['us', 'austin-tx', '33139', 'brooklyn-ny', 'manhattan-ny', 'district-of-columbia-dc', 'philadelphia-pa', '60614', 'honolulu-hi', 'fips-36103', 'baltimore-md', '15904', 'fips-24031', 'san-francisco-ca']
/** Little income and a lot saved: many of them need no loan, whichever one they ask about. */
const retired = fc.tuple(scenarioArb, between(15_000, 60_000), between(300_000, 1_500_000)).map(([s, annualIncome, cash]) => ({ ...s, annualIncome, cash }))
const numbersArb = fc.record({
  // Most are the kind of buyer that the loan they ask about is for. The others see a page that says why it is closed to them.
  scenario: fc.tuple(fc.oneof(scenarioArb, retired), fc.constantFrom(...PROGRAMS), fc.constantFrom(true, true, true, true, false)).map(([s, program, eligible]) => ({
    ...s, program,
    ...(eligible && program === 'va' ? { va: 'first' as const } : {}),
    ...(eligible && program === 'usda' ? { usdaArea: true, termYears: 30 as const } : {}),
    ...(eligible && program === 'jumbo' ? { annualIncome: s.annualIncome + 400_000, cash: s.cash + 400_000, creditScore: Math.max(s.creditScore, 720) } : {}),
  })),
  area: fc.constantFrom(...PLACES).map((id) => getArea(id)!),
  homePrice: fc.option(between(20_000, 3_000_000).map(Math.round), { nil: null, freq: 2 }),
  extra: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 3_000 })),
  rise: fc.constantFrom(0, 2, 3, 6),
})

describe('every part of the page', () => {
  it('has words and numbers for any buyer, in every program', () => {
    const seen = { programs: new Set<string>(), withoutLoan: 0, nothing: 0, homes: 0 }
    fc.assert(fc.property(numbersArb, (now) => {
      const { best } = evaluate(now.scenario, placeOf(now.area, market.insuranceIndex), RATES)
      if (best) seen.programs.add(best.program)
      if (best?.position?.loan === 0 && now.scenario.program !== 'cash') seen.withoutLoan++
      if (!best) seen.nothing++
      if (now.homePrice !== null) seen.homes++
      expect(slips(renderToStaticMarkup(createElement(Page, { now, charts: false })))).toEqual([])
    }), runs(600))
    expect(seen.programs.size).toBe(6)
    expect(Math.min(seen.withoutLoan, seen.nothing, seen.homes)).toBeGreaterThan(20)
  })
  it('has a chart and a map for any buyer', () => {
    let drawn = 0
    fc.assert(fc.property(numbersArb, (now) => {
      const html = renderToStaticMarkup(createElement(Page, { now, charts: true }))
      expect(slips(html)).toEqual([])
      expect(strays(html)).toEqual([])
      expect(html).toContain('data-testid="roof"')
      if (html.includes('class="tone-income')) drawn++
    }), runs(100))
    expect(drawn).toBeGreaterThan(15)
  })
  it('says in the home check what would do it, and what would not', () => {
    const check = (id: string, price: number, change: Partial<Scenario>) => {
      const scenario = { ...DEFAULT_SCENARIO, monthlyDebts: 0, ...change }
      const area = getArea(id)!
      return wordsOf(renderToStaticMarkup(createElement(HomeCheck, { scenario, area, place: placeOf(area, market.insuranceIndex), rates: RATES, price, onPrice: nothing, onApply: nothing })))
    }
    // Savings from a link can have cents, and be just enough. It said that -$0.50 was left in the bank.
    const { cash } = evaluateHome({ ...DEFAULT_SCENARIO, program: 'cash', reserveMonths: 0 }, placeOf(getArea('austin-tx')!, market.insuranceIndex), RATES, 61_000).best!.position!
    const saved = Math.ceil(cash.toClose * 100) / 100
    expect(saved % 1).toBeLessThan(0.9)
    expect(check('austin-tx', 61_000, { annualIncome: 130_000, program: 'cash', reserveMonths: 0, cash: saved })).toMatch(/That leaves \$0 in the bank\./)
    // A little short of paying for all of it.
    const near = check('austin-tx', 450_000, { annualIncome: 24_000, cash: 458_000 })
    expect(near).toMatch(/Any one of these would do it Earn \$2\d,\d{3} a year \$[\d,]+ more Have \$459,309 saved and pay cash \$1,309 more/)
    expect(near).not.toMatch(/would not be enough/)
    // With enough for the down payment on a loan, nobody is told to pay cash.
    expect(check('austin-tx', 400_000, { annualIncome: 130_000, cash: 15_000 })).toMatch(/This would do it Have \$\d\d,\d{3} saved \$[\d,]+ more More income alone would not be enough\./)
    // The smallest change to what they typed, and not the down payment we would choose.
    expect(check('baltimore-md', 238_000, { annualIncome: 96_000, cash: 71_000, creditScore: 700, down: { kind: 'percent', value: 3 } })).toMatch(/The least is \$8,330 \(3\.5%\), with an FHA loan\. This would do it Put \$8,330 down, with an FHA loan \$1,190 more/)
    // The loan that comes closest is the one it would be anyway.
    expect(check('austin-tx', 300_000, { program: 'fha', down: { kind: 'percent', value: 20 } })).toMatch(/An FHA loan comes closest\. .+ Put \$[\d,]+ down \$[\d,]+ less/)
  })
  it('says on the page what the loan behind another down payment depends on, once', () => {
    const scenario: Scenario = { ...DEFAULT_SCENARIO, annualIncome: 90_000, monthlyDebts: 0, cash: 30_000, homeType: 'condo', hoaPerMonth: 250, down: { kind: 'percent', value: 3 } }
    const now: Numbers = { scenario, area: getArea('austin-tx')!, homePrice: 200_000, extra: 0, rise: 0 }
    const html = renderToStaticMarkup(createElement(Page, { now, charts: false }))
    const about = (id: string) => [...html.matchAll(new RegExp(`data-testid="${id}">([^<]*)<`, 'g'))].map(([, text]) => text.replace(/ In any other building .+/, ''))
    const FHA = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    expect(wordsOf(html)).toMatch(/With the best down payment, the answer is \$[\d,]+, with an FHA loan\./)
    expect(wordsOf(html)).toMatch(/The least is \$7,000 \(3\.5%\), with an FHA loan\. This would do it Put \$7,000 down, with an FHA loan/)
    // Under the price, and in the home check.
    expect([about('caution'), about('home-caution'), about('loans-note')]).toEqual([[FHA], [FHA], []])
  })
  /** What a loan depends on that the numbers don't tell. */
  const CONDITION: Partial<Record<ProgramId, string>> = { fha: 'FHA only lends on condos', va: 'VA only lends on condos', usda: "USDA's income limit is $122,800" }
  const conditionOf = (id: ProgramId, s: Scenario) => ((id === 'usda' ? s.annualIncome > 122_800 : s.homeType === 'condo') ? CONDITION[id] : undefined)
  const notesOn = (scenario: Scenario, area: Area, place: Place, price: number) => {
    const html = renderToStaticMarkup(createElement(HomeCheck, { scenario, area, place, rates: RATES, price, onPrice: nothing, onApply: nothing }))
    return { html, notes: wordsOf([...html.matchAll(/data-testid="home-caution">([^<]*)</g)].map((m) => m[1]).join(' ')) }
  }
  /** Half of them want a condo, and the others a rural home, many with an income that only a larger household may have. */
  const depending = (now: Numbers, rural: boolean): Scenario => ({
    ...now.scenario, ...(rural ? { homeType: 'house', usdaArea: true, termYears: 30, annualIncome: now.extra ? 122_801 + (now.scenario.annualIncome % 39_000) : now.scenario.annualIncome } : { homeType: 'condo' }),
  })
  it('says what the loan behind every way out depends on, before anyone takes it', () => {
    let [taken, might, inCash] = [0, 0, 0]
    fc.assert(fc.property(numbersArb, fc.boolean(), between(1, 1.7), (now, rural, times) => {
      const s = depending(now, rural)
      const place = placeOf(now.area, market.insuranceIndex)
      const price = Math.round(Math.max(60_000, (evaluate(s, place, RATES).best?.price ?? 0) * times))
      const answer = evaluateHome(s, place, RATES, price)
      if (answer.best?.affordable) return
      const { html, notes } = notesOn(s, now.area, place, price)
      const has = (id: ProgramId, then: Scenario, why: string) => {
        const condition = conditionOf(id, then)
        if (condition) expect(notes, `${why}: ${JSON.stringify({ s, price, place: now.area.id })}`).toContain(condition)
        return condition !== undefined
      }
      for (const { id, change, by } of waysToReach(s, answer).ways) {
        const next = { ...s, ...change }
        const { best } = evaluateHome(next, place, change ? RATES : shiftMarket(RATES, -by / 100), price)
        if (!best?.affordable || !best.position!.loan || !has(best.program, next, id)) continue
        taken++
        if (!answer.best?.position?.loan) inCash++
      }
      const loan = answer.best && lenderMightApprove(s, place, RATES, price)
      if (loan) { expect(html).toContain('One might still approve this home.'); if (has(loan.program, s, 'might')) might++ }
    }), runs(2_000))
    expect(taken).toBeGreaterThan(300)
    expect(inCash).toBeGreaterThan(80)
    expect(might).toBeGreaterThan(15)
    // Lower rates can lead to another loan as well. Here an FHA loan comes closest, and at 0.89 points less a USDA loan works.
    const family: Scenario = { ...DEFAULT_SCENARIO, annualIncome: 125_000, cash: 30_000, creditScore: 700, usdaArea: true }
    const { html, notes } = notesOn(family, getArea('us')!, REAL.cook, 360_000)
    expect([...html.matchAll(/data-testid="way-(\w+)"/g)].map((m) => m[1])).toEqual(['cash', 'rate'])
    expect(evaluateHome(family, REAL.cook, RATES, 360_000).best!.program).toBe('fha')
    expect(notes).toMatch(/for five to eight\. A smaller household can't get the USDA loan here\.$/)
  })
  it('says what the loans behind "It would still fit if…" depend on as well', () => {
    let [within, other] = [0, 0]
    fc.assert(fc.property(numbersArb, fc.boolean(), between(0.4, 1), (now, rural, share) => {
      // Any loan will do, so that it can be another one than today's.
      const s: Scenario = { ...depending(now, rural), program: 'best', down: { kind: 'best' } }
      const place = placeOf(now.area, market.insuranceIndex)
      const price = Math.round((evaluate(s, place, RATES).best?.price ?? 0) * share)
      if (price < 40_000) return
      const { html, notes } = notesOn(s, now.area, place, price)
      const words = wordsOf(html)
      const [income, points] = [/income fell to \$([\d,]+)/, /rates rose ([\d.]+) points/].map((amount) => Number(amount.exec(words)?.[1].replace(/,/g, '') ?? 0))
      const today = evaluateHome(s, place, RATES, price).best
      // Someone who asked for a jumbo loan has none for a home this cheap.
      if (!today?.affordable) return
      const cases: [Scenario, RatesByTerm][] = income ? [[{ ...s, annualIncome: income }, RATES]] : []
      if (points) cases.push(s.ratePercent === null ? [s, shiftMarket(RATES, points / 100)] : [{ ...s, ratePercent: s.ratePercent + points }, RATES])
      for (const [then, rates] of cases) {
        const best = evaluateHome(then, place, rates, price).best!
        expect(best.affordable, words).toBe(true)
        const condition = best.position!.loan ? conditionOf(best.program, then) : undefined
        if (!condition) continue
        expect(notes, `${words}: ${JSON.stringify({ s, price, place: now.area.id })}`).toContain(condition)
        within++
        if (best.program !== today.program) other++
      }
    }), runs(1_500))
    expect(within).toBeGreaterThan(150)
    expect(other).toBeGreaterThan(12)
  })
  it('says what the loans behind the moves depend on, unless it is said above them', () => {
    let [led, bare] = [0, 0]
    fc.assert(fc.property(numbersArb, fc.boolean(), (now, rural) => {
      const s: Scenario = { ...depending(now, rural), program: 'best' }
      const place = placeOf(now.area, market.insuranceIndex)
      const answer = evaluate(s, place, RATES)
      const levers = rankLevers(s, place, RATES)
      const { cautions } = explain(s, place, RATES, answer)
      const html = renderToStaticMarkup(createElement(Moves, { levers, scenario: s, said: cautions, onApply: nothing }))
      const notes = wordsOf([...html.matchAll(/data-testid="moves-note">([^<]*)</g)].map((m) => m[1]).join(' '))
      const conditions = levers.filter((l) => l.gain > 0 && html.includes(`data-testid="move-${l.id}"`)).flatMap((l) => {
        const then = { ...s, ...l.change(s) }
        const best = evaluate(then, place, RATES).best!
        return (best.position!.loan && conditionOf(best.program, then)) || []
      })
      for (const condition of conditions) {
        // A move that only a larger household can make says so in its own row.
        if (condition === CONDITION.usda && html.includes('are only for households of five or more')) continue
        expect(`${cautions.join(' ')} ${notes}`, JSON.stringify({ s, place: now.area.id })).toContain(condition)
        if (notes.includes(condition)) led++
      }
      for (const condition of Object.values(CONDITION)) if (notes.includes(condition)) expect([cautions.join(' ').includes(condition), conditions.includes(condition)]).toEqual([false, true])
      if (!notes) bare++
    }), runs(1_500))
    expect(led).toBeGreaterThan(20)
    expect(bare).toBeGreaterThan(200)
  })
  it('offers no button for what nobody can choose: the market rate', () => {
    const place = placeOf(getArea('us')!, market.insuranceIndex)
    for (const ratePercent of [null, 7]) {
      const s = { ...DEFAULT_SCENARIO, ratePercent }
      const levers = rankLevers(s, place, RATES).filter(({ id }) => ['income', 'cash', 'rate'].includes(id))
      const html = renderToStaticMarkup(createElement(Moves, { levers, scenario: s, said: [], onApply: nothing }))
      const row = (id: string) => html.split(`data-testid="move-${id}"`)[1].split('</li>')[0]
      expect(['income', 'cash', 'rate'].map((id) => row(id).includes('<button'))).toEqual([true, true, ratePercent !== null])
    }
  })
  it('says why the main chart has an empty part, or nothing at all', () => {
    const chart = (change: Partial<Scenario>) => {
      const s = { ...DEFAULT_SCENARIO, ...change }
      const place = placeOf(getArea('us')!, market.insuranceIndex)
      const html = renderToStaticMarkup(createElement(RoofChart, { scenario: s, place, rates: RATES, price: evaluate(s, place, RATES).best?.price ?? 0, onMove: nothing }))
      expect(strays(html)).toEqual([])
      return wordsOf(html)
    }
    expect(chart({ monthlyDebts: 3_000 })).toMatch(/No loan works Too little left for a home/)
    // Rural loans end at an income, far left of this map's edge. The scale once came from that edge, and the side views left the page.
    const rural = { usdaArea: true, program: 'usda' } as const
    expect(chart(rural)).toMatch(/Past \$162,100 of income, the USDA loan closes and the price drops\./)
    expect(chart({ ...rural, annualIncome: 400_000 })).toMatch(/No loan works Too much income for this loan/)
    expect(chart({ ...rural, monthlyDebts: 3_000 })).toMatch(/No loan works Too little for this loan/)
    // A down payment can close the map too. It said that there was "too little left for a home", with $750,000 in the bank.
    expect(chart({ annualIncome: 24_000, monthlyDebts: 0, cash: 750_000, down: { kind: 'dollars', value: 700_000 } })).toMatch(/No loan works Not with this down payment/)
    expect(chart({ down: { kind: 'percent', value: 2 } })).toMatch(/None of these mixes buys a home with this down payment\./)
    expect(chart({ down: { kind: 'percent', value: 2 }, program: 'fha' })).toMatch(/None of these mixes buys a home with this loan and down payment\./)
    // Debts that leave nothing for a home are not the down payment's fault, whatever was typed there.
    const debts = { annualIncome: 52_000, monthlyDebts: 2_000, cash: 112_000, down: { kind: 'percent', value: 10 } } as const
    expect(chart(debts)).toMatch(/No loan works Too little left for a home/)
    expect(chart({ ...debts, program: 'fha' })).toMatch(/No loan works Too little for this loan/)
    expect(chart({ ...debts, monthlyDebts: 20_000 })).toMatch(/None of these mixes buys a home with a loan\./)
    expect(chart({ ...debts, monthlyDebts: 20_000, program: 'fha' })).toMatch(/None of these mixes buys a home with this loan\./)
    expect(chart({ program: 'cash', cash: 5_000, hoaPerMonth: 5_000, reserveMonths: 12 })).toMatch(/None of these mixes buys a home without a loan\./)
    // Closed to this buyer whatever they earn or save.
    const closed = chart({ program: 'va' })
    expect(closed).toMatch(/None of these mixes buys a home with this loan\./)
    expect(closed).not.toMatch(/Too (little|much)|small numbers|\$1 /)
  })
  it('blames the down payment only where another one would do', () => {
    // Most put down a good part of what they have, which leaves a band at the foot of the map. The others have debts.
    const typed = fc.oneof(between(0.2, 1).map((share) => ({ share, percent: 0, monthlyDebts: 0 })), fc.record({ share: fc.constant(0), percent: fc.constantFrom(3.5, 5, 10, 20, 35), monthlyDebts: between(500, 6_000) }))
    const said = { down: 0, little: 0, tooMuch: 0 }
    fc.assert(fc.property(numbersArb, typed, (now, { share, percent, monthlyDebts }) => {
      const down = share ? { kind: 'dollars' as const, value: Math.round(now.scenario.cash * share) } : { kind: 'percent' as const, value: percent }
      const s: Scenario = { ...now.scenario, down, monthlyDebts }
      const place = placeOf(now.area, market.insuranceIndex)
      const price = (change: Partial<Scenario>) => evaluate({ ...s, ...change }, place, RATES).best?.price ?? 0
      const html = renderToStaticMarkup(createElement(RoofChart, { scenario: s, place, rates: RATES, price: price({}), onMove: nothing }))
      const label = html.match(/translate\(([\d.]+),([\d.]+)\)"[^>]*>(?:(?!<\/g>).)*?No loan works<\/text>(?:(?!<\/g>).)*?(Not with this down payment|Too little[^<]*|Too much[^<]*)/)
      if (!label) return
      // The map is 478 by 440 pixels on the server, from 50 and 26 on.
      const at = { annualIncome: ((Number(label[1]) - 50) / 478) * axisMax(s.annualIncome, 1.75, 60_000), cash: (1 - (Number(label[2]) - 26) / 440) * axisMax(s.cash, 2, 40_000) }
      expect(price(at)).toBe(0)
      const freely = price({ ...at, down: { kind: 'best' } })
      if (label[3].startsWith('Not')) { said.down++; expect(freely).toBeGreaterThan(0) }
      else if (label[3].startsWith('Too little')) { said.little++; expect(freely).toBe(0) }
      else { said.tooMuch++; expect([s.program, at.annualIncome > 162_100]).toEqual(['usda', true]) }
    }), runs(400))
    expect(Math.min(said.down, said.little)).toBeGreaterThan(20)
    expect(said.tooMuch).toBeGreaterThan(0)
  })
  it('names its sources the way they ask for, and says what is our own', () => {
    const now: Market = { ...market, source: 'CFPB', sourceUrl: 'https://example.test', ageDays: 7, stale: false, insuranceIndexFrom: { month: '2026-11', retrieved: '2026-12-27' } }
    const words = wordsOf(renderToStaticMarkup(createElement(About, { market: now, surveyYears: '2020-2024' }))).replace(/ ([.,])/g, '$1')
    // What the Bureau of Labor Statistics wants to see beside its data, with the month it stands for and the day we fetched it.
    expect(words).toContain('moved to November 2026 with a Bureau of Labor Statistics price index, retrieved December 27, 2026. BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov.')
    expect(words).toContain('7.20% for 30 years in the week of Dec 21. It comes out weekly')
    expect(words).toContain('Our own calculation from the Census Bureau’s survey, 2020 to 2024')
    expect(words).toContain('the city’s own in Falls Church, Virginia')
    // Handbook 4000.1, II.A.5.d.viii: 31/43, 37/47 or 40/50 where a person approves the loan. Its software has no such limit, so nobody may take ours for one.
    expect(words).toContain('HUD names a highest debt limit only for loans its software doesn’t approve, 43% to 50% of income, and the VA names none. The 50% used here is our own assumption.')
    expect(words).toContain('Mortgage insurance on conventional loans, and what your score and down payment do to their rate, are our own estimates, not a price list.')
    expect(words).toContain('owner’s title insurance (which is optional)')
    expect(words).toContain('Average fees from the same loan records: lenders’ by kind of loan, and title fees for your state, your part of it or your county (the US average without a place, and in Puerto Rico). Then typical recording fees, the taxes that states, counties and towns publish for buyers, and what is paid ahead: a year of insurance and, with a loan, 2 more months of it and 4 months of property tax. With a loan, the title insurance in them is the lender’s policy at its full price.')
    // What FHFA wants to see beside its limits.
    expect(words).toContain('This product uses FHFA data but is neither endorsed nor certified by FHFA.')
    // The view inside a chat shows the insurance only when it is open in full. An answer saved before December 30, 2026 has no day.
    const inChat = (full: boolean, retrieved?: string) => wordsOf(renderToStaticMarkup(createElement(View, {
      given: { scenario: buyer({ annualIncome: 110_000, cash: 60_000 }), area: getArea('austin-tx')!, price: null, market: { weekOf: market.weekOf, byTerm: market.byTerm, insuranceIndex: market.insuranceIndex, retrieved } },
      saved: null, full, onFull: nothing, onSettled: nothing, onOpen: null,
    })))
    const vouch = 'BLS.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS.gov.'
    const fhfa = 'This product uses FHFA data but is neither endorsed nor certified by FHFA.'
    expect(inChat(true, '2026-12-27')).toContain(`${fhfa} Insurance follows an index of the Bureau of Labor Statistics, retrieved December 27, 2026. ${vouch}`)
    expect(inChat(true)).toContain(`${fhfa} Insurance follows an index of the Bureau of Labor Statistics. ${vouch}`)
    expect(inChat(false, '2026-12-27')).toContain(fhfa)
    expect(inChat(false, '2026-12-27')).not.toContain('BLS.gov')
    expect(words).toContain('It is not a loan offer or financial advice.')
    expect(words).not.toMatch(/real.?time|live rates?/i)
  })

  it('would notice a number that went wrong', () => {
    const marks = ['<p>$NaN a month</p>', '<b>undefined</b>', '<p>pays <!-- -->null</p>', '<p>$-3</p>', '<path d="M0 NaNL1 2"/>', '<rect width="Infinity"/>', '<p>[object Object]</p>']
    for (const html of marks) expect(slips(html), html).toHaveLength(1)
    expect(strays('<svg viewBox="0 0 680 700"><path d="M10 20L500.5 9000"/><line x1="-9" x2="4e5"/><path d="M0 0L680 700"/></svg>')).toHaveLength(2)
    expect(slips('<p class="nothing">You could pay $0 a month, or −$3</p><style>a{b:NaN}</style>')).toEqual([])
  })
})
