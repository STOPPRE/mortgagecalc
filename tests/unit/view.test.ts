import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { checkScenario, evaluate, explain, fillUnknowns, INSURANCE_INDEX, placeOf, type Area, type Scenario, type Unknown } from '@/engine'
import { fromHash, toHash } from '@/lib/link'
import { findArea, understand } from '@/mcp/context'
import { budget, buyer as buyerInput, costs, homePrice, loan, place } from '@/mcp/inputs'
import { viewPage } from '@/mcp/view/page'
import { report, toolInput } from '@/mcp/view/report'
import { SAVED_QUOTE } from '@/server/market'
import { countyAreas, getArea } from '@/server/places'
import { buyer, scenarioArb } from './helpers/people'
import { runs } from './helpers/specs'

vi.mock('@/server/market', async (original) => ({
  ...(await original<typeof import('@/server/market')>()),
  getMarket: vi.fn(async () => ({ ...SAVED_QUOTE, ageDays: 6, stale: false, source: 'test', sourceUrl: 'https://example.test', insuranceIndex: INSURANCE_INDEX.latest.value, insuranceIndexFrom: { month: '2026-11', retrieved: '2026-12-27' } })),
}))

const Input = z.strictObject({ ...buyerInput, ...place, ...budget, ...loan, ...costs, home_price_usd: homePrice.optional() })
/** Every choice a person can make in the view, not only the ones the other tests vary. */
const anyChoice: fc.Arbitrary<Scenario> = fc.record({
  s: scenarioArb,
  program: fc.constantFrom('best' as const, 'conventional' as const, 'fha' as const, 'va' as const, 'usda' as const, 'jumbo' as const, 'cash' as const),
  down: fc.oneof(
    fc.constant({ kind: 'best' as const }),
    fc.integer({ min: 1, max: 100 }).map((value) => ({ kind: 'percent' as const, value })),
    fc.integer({ min: 0, max: 900_000 }).map((value) => ({ kind: 'dollars' as const, value })),
  ),
}).map(({ s, program, down }) => {
  const cents = (n: number) => Math.round(n * 100) / 100
  // Points only exist in a comparison an assistant makes. The page and the view have no box for them.
  return { ...s, annualIncome: cents(s.annualIncome), monthlyDebts: cents(s.monthlyDebts), cash: cents(s.cash), hoaPerMonth: cents(s.hoaPerMonth), pointsPercent: 0, program, down }
}).filter((s) => checkScenario(s).length === 0)
const areas = [getArea('us')!, getArea('tx')!, getArea('austin-tx')!, getArea('78704')!, ...countyAreas().filter((_, i) => i % 97 === 0)]
const areaArb = fc.constantFrom(...areas)

describe('the view inside a chat', () => {
  it('is built from the code as it stands (if not: npm run mcp:view)', async () => {
    const { buildView } = await import('../../scripts/build-view.mjs')
    expect((await buildView()) === viewPage()).toBe(true)
  })

  it('is one page that loads nothing else', () => {
    expect(viewPage()).toMatch(/^<!doctype html>/)
    expect(viewPage().length).toBeLessThan(700_000)
    const [head] = viewPage().split('<body>')
    expect(head).not.toMatch(/<link|<script|@import|url\((?!["']?data:)/)
    expect(viewPage().match(/<script type="module">/g)).toHaveLength(1)
    expect(viewPage()).not.toMatch(/<script[^>]* src=/)
  })

  it('tells the assistant numbers that lead back to the same question', async () => {
    await fc.assert(fc.asyncProperty(anyChoice, areaArb, fc.option(fc.integer({ min: 50_000, max: 3_000_000 }), { nil: null }), async (s, area, price) => {
      const input = Input.parse(JSON.parse(JSON.stringify(toolInput(s, area, price))))
      const heard = await understand(input)
      expect(heard.scenario).toEqual(s)
      expect(heard.area.id).toBe(area.id)
      expect(input.home_price_usd ?? null).toBe(price)
    }), runs(150))
  })

  it('names every county in a way the tools understand', () => {
    // The District of Columbia is both a state and a county, and 40 cities belong to no county, so what counts is getting the same numbers.
    const numbers = ({ id: _, fips: __, label: ___, county: ____, ...rest }: Area) => rest
    for (const area of countyAreas()) expect(numbers(findArea(area.label)), area.label).toEqual(numbers(area))
  })

  it('remembers changes through the same link the web page uses', () => {
    fc.assert(fc.property(anyChoice, areaArb, (scenario, area) => {
      expect(fromHash(toHash({ scenario, areaId: area.id, homePrice: null, extra: 0, rise: 0 })).scenario).toEqual(scenario)
    }), runs(150))
  })

  it('sums up what is on screen in words', () => {
    const area = getArea('austin-tx')!
    const say = (scenario: Scenario, price: number | null) => {
      const where = placeOf(area)
      const answer = evaluate(scenario, where, SAVED_QUOTE.byTerm)
      return report({ scenario, area, homePrice: price, extra: 0, rise: 0 }, { rates: SAVED_QUOTE.byTerm, place: where, answer, words: explain(scenario, where, SAVED_QUOTE.byTerm, answer) })
    }
    const s = buyer({ annualIncome: 110_000, cash: 60_000, monthlyDebts: 500 })
    expect(say(s, null)).toMatch(/Highest price \$3\d\d,\d{3} with an? .+ loan, \$2,8\d\d a month and \$\d\d,\d{3} down\./)
    expect(say(s, 200_000)).toMatch(/The \$200,000 home they are checking fits, at \$[\d,]+ a month\./)
    expect(say(s, 900_000)).toContain('The $900,000 home they are checking does not fit.')
    expect(say({ ...s, annualIncome: 0, cash: 0 }, null)).toContain('No home price works.')
    // Paying it all is no loan, and nobody should read "an all cash loan".
    expect(say({ ...s, cash: 600_000, program: 'cash' }, null)).toMatch(/Highest price \$5\d\d,\d{3} without a loan, \$[\d,]+ a month\./)
    expect(say({ ...s, annualIncome: 0, cash: 600_000, monthlyDebts: 0 }, 300_000)).toMatch(/The \$300,000 home they are checking only works without a loan: paying cash takes \$3\d\d,\d{3} in all\./)
    // Not when a loan would do as well, with more down or of another kind.
    const rich = { ...s, annualIncome: 60_000, cash: 600_000, monthlyDebts: 0 }
    expect(say({ ...rich, down: { kind: 'percent', value: 20 } }, 450_000)).toMatch(/The \$450,000 home they are checking does not fit with 20% down, but would with \$\d\d\d,\d{3} down, or without a loan: paying cash takes \$4\d\d,\d{3} in all\./)
    expect(say({ ...rich, annualIncome: 150_000, program: 'jumbo' }, 400_000)).toMatch(/The \$400,000 home they are checking does not fit with a jumbo loan, but would without a loan: paying cash takes \$4\d\d,\d{3} in all\./)
    expect(say({ ...s, cash: 45_000, down: { kind: 'percent', value: 30 } }, 150_000)).toMatch(/does not fit with 30% down, but would with \$[\d,]+ down\./)
    expect(JSON.parse(say(s, 200_000).split('tool input: ')[1])).toMatchObject({ annual_income_usd: 110_000, location: 'Austin, TX', home_price_usd: 200_000 })
  })

  /** The view as it is drawn: amounts nobody gave are worked out from the home's price. */
  const shown = (scenario: Scenario, price: number, more: { extra?: number; rise?: number; unknown?: Unknown } = {}) => {
    const area = getArea('denver-co')!
    const where = placeOf(area)
    const filled = more.unknown ? fillUnknowns(scenario, more.unknown, where, SAVED_QUOTE.byTerm, price) ?? scenario : scenario
    const answer = evaluate(filled, where, SAVED_QUOTE.byTerm)
    return report({ scenario: filled, area, homePrice: price, extra: 0, rise: 0, ...more }, { rates: SAVED_QUOTE.byTerm, place: where, answer, words: explain(filled, where, SAVED_QUOTE.byTerm, answer) }, scenario)
  }
  it('never hands the assistant an amount it worked out as the user\'s own', () => {
    const nobody = buyer({ annualIncome: 0, cash: 0, monthlyDebts: 400 })
    const said = shown(nobody, 450_000, { unknown: { income: true, cash: true } })
    expect(said).toMatch(/A \$450,000 home takes an income of \$1\d\d,\d{3} a year and \$1\d\d,\d{3} in cash, with a conventional loan and \$[\d,]+ a month\. The view worked this out: the user has not said what they earn or have saved\./)
    const input = JSON.parse(said.split('tool input: ')[1])
    expect(input).toMatchObject({ home_price_usd: 450_000, monthly_debts_usd: 400 })
    expect(Object.keys(input)).not.toEqual(expect.arrayContaining(['annual_income_usd']))
    expect(Object.keys(input)).not.toEqual(expect.arrayContaining(['cash_available_usd']))
    const half = shown({ ...nobody, annualIncome: 160_000 }, 450_000, { unknown: { income: false, cash: true } })
    expect(half).toMatch(/A \$450,000 home takes \$[\d,]+ in cash, with .+ the user has not said what they have saved\./)
    expect(JSON.parse(half.split('tool input: ')[1])).toMatchObject({ annual_income_usd: 160_000 })
    const rich = shown({ ...nobody, cash: 700_000 }, 450_000, { unknown: { income: true, cash: false } })
    expect(rich).toMatch(/The \$700,000 saved can pay for a \$450,000 home without a loan, whatever they earn: it takes \$4\d\d,\d{3} in all, and then \$[\d,]+ a month\. The user has not said what they earn\./)
    expect(rich).not.toContain('takes an income')
    // The same where no loan would do. It said the home doesn't fit.
    const barred = shown({ ...nobody, cash: 700_000, creditScore: 480 }, 450_000, { unknown: { income: true, cash: false } })
    expect(barred).toMatch(/The \$700,000 saved can pay for a \$450,000 home without a loan, whatever they earn: it takes \$4\d\d,\d{3} in all, and then \$[\d,]+ a month\. No loan is open at this credit score\. .+ The user has not said what they earn\./)
    expect(barred).not.toMatch(/does not fit|takes an income/)
    expect(Object.keys(JSON.parse(barred.split('tool input: ')[1]))).not.toContain('annual_income_usd')
  })
  it('names an extra payment and a yearly rise', () => {
    const s = buyer({ annualIncome: 150_000, cash: 120_000 })
    expect(shown(s, 400_000)).not.toMatch(/extra|rise/)
    expect(shown(s, 400_000, { extra: 300 })).toMatch(/Paying \$300 more a month ends the loan .+ sooner and saves \$[\d,]+ in interest\. To follow that loan, use project_loan\./)
    expect(shown(s, 400_000, { rise: 3 })).toContain('They let taxes, insurance and dues rise 3% a year.')
  })
})
