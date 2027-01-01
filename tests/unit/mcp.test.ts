import { readFileSync } from 'node:fs'
import type { Client } from '@modelcontextprotocol/client'
import fc from 'fast-check'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { closingSource, evaluate, INSURANCE_INDEX, placeOf, RULES } from '@/engine'
import { getMarket, SAVED_QUOTE } from '@/server/market'
import { countyAreas, getArea } from '@/server/places'
import { cashBlock } from '@/mcp/outputs'
import { SITE, VIEW_KEY, VIEW_URI, type Given } from '@/mcp/view/contract'
import { ask, connect, type Answer } from './helpers/agent'
import { runs } from './helpers/specs'

// The feeds have their own tests. Here every answer uses the saved week, so nothing touches the network.
vi.mock('@/server/market', async (original) => ({
  ...(await original<typeof import('@/server/market')>()),
  getMarket: vi.fn(async () => ({ ...SAVED_QUOTE, ageDays: 6, stale: false, source: 'CFPB Average Prime Offer Rate', sourceUrl: 'https://example.test', insuranceIndex: INSURANCE_INDEX.latest.value, insuranceIndexFrom: { month: '2026-11', retrieved: '2026-12-27' } })),
}))

let client: Client
beforeAll(async () => { client = await connect() })
const call = (name: string, input: Record<string, unknown>) => ask(client, name, input)
const ok = async (name: string, input: Record<string, unknown>) => {
  const r = await call(name, input)
  expect(r.isError, r.text).toBe(false)
  return r
}

const BUYER = { annual_income_usd: 110_000, cash_available_usd: 60_000, monthly_debts_usd: 500 }
const money = (n: number) => `$${n.toLocaleString('en-US')}`

const monthlyParts = ['principal_and_interest_usd', 'mortgage_insurance_usd', 'property_tax_usd', 'home_insurance_usd', 'hoa_usd']
const cashParts = ['down_payment_usd', 'closing_costs_usd', 'reserves_usd']
/** Numbers an agent will add up in front of someone have to add up. */
function addsUp({ data: { loan, monthly, cash } }: Answer) {
  const sum = (o: Record<string, number>, keys: string[]) => keys.reduce((t, k) => t + o[k], 0)
  expect(sum(monthly, monthlyParts)).toBe(monthly.total_usd)
  expect(sum(cash, cashParts)).toBe(cash.total_needed_usd)
  expect(cash.down_payment_usd + cash.closing_costs_usd).toBe(cash.due_at_closing_usd)
  expect(loan.down_payment_usd + loan.loan_amount_usd).toBe(loan.home_price_usd)
  expect(cash.down_payment_usd).toBe(loan.down_payment_usd)
  for (const v of [...Object.values(monthly), ...Object.values(cash)]) expect(Number.isInteger(v) && (v as number) >= 0).toBe(true)
}

describe('what an agent sees before calling anything', () => {
  it('lists nine read-only tools, fully described', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(['estimate_affordability', 'evaluate_home', 'compare_scenarios', 'find_affordable_places', 'project_loan', 'get_housing_market_data', 'project_growth', 'plan_loan_payoff', 'compare_start_ages'])
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy()
      expect(t.annotations, t.name).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true })
      expect(typeof t.annotations!.openWorldHint, t.name).toBe('boolean')
      // Claude cuts descriptions at 4,096 characters. A one-liner isn't enough to choose by.
      expect(t.description!.length, t.name).toBeGreaterThan(250)
      expect(t.description!.length, t.name).toBeLessThan(1_500)
      expect(t.inputSchema.additionalProperties, t.name).toBe(false)

      const undescribed: string[] = []
      const walk = (schema: any, at: string) => {
        for (const [key, value] of Object.entries<any>(schema.properties ?? {})) {
          const inside = value.items?.properties ? value.items : value
          if (!value.description && !inside.properties) undescribed.push(`${at}.${key}`)
          if (inside.properties) walk(inside, `${at}.${key}`)
        }
      }
      walk(t.inputSchema, t.name)
      expect(undescribed.filter((k) => !/\.(scenarios|home_price_usd)$/.test(k))).toEqual([])
    }
    // The whole list is read into an agent's context on every conversation.
    const added = ['project_growth', 'plan_loan_payoff', 'compare_start_ages']
    const size = (suite: boolean) => JSON.stringify(tools.filter((t) => added.includes(t.name) === suite)).length
    expect(size(false)).toBeLessThan(60_000)
    // The home tools keep the limit they always had. A tool for another calculator gets 5,000 characters or so.
    expect(size(true)).toBeLessThan(added.length * 5_000)
  })

  it('gives every value one type, as some model providers accept no lists of types', async () => {
    const { tools } = await client.listTools()
    const lists: string[] = []
    let seen = 0
    const walk = (value: unknown, at: string) => {
      if (typeof value !== 'object' || value === null) return
      if (!Array.isArray(value) && 'type' in value && typeof value.type !== 'object') seen++
      if (!Array.isArray(value) && 'type' in value && Array.isArray(value.type)) lists.push(at)
      for (const [key, inside] of Object.entries(value)) walk(inside, `${at}.${key}`)
    }
    for (const t of tools) walk({ takes: t.inputSchema, returns: t.outputSchema }, t.name)
    expect(lists).toEqual([])
    expect(seen).toBeGreaterThan(200)
  })

  it('tells the agent which tool answers which question', () => {
    const text = client.getInstructions()!
    for (const name of ['estimate_affordability', 'evaluate_home', 'compare_scenarios', 'find_affordable_places', 'project_loan', 'get_housing_market_data', 'project_growth', 'plan_loan_payoff', 'compare_start_ages']) expect(text).toContain(name)
    expect(text.length).toBeLessThan(2_000)
  })

  it('serves its method and each loan type\'s rules', async () => {
    const { resources } = await client.listResources()
    expect(resources.map((r) => r.uri).sort()).toEqual([
      'mortgage://methodology', ...['cash', 'conventional', 'fha', 'jumbo', 'usda', 'va'].map((p) => `mortgage://programs/${p}`), VIEW_URI,
    ])
    for (const { uri } of resources.filter((r) => r.uri !== VIEW_URI)) {
      const { contents } = await client.readResource({ uri })
      const text = (contents[0] as { text: string }).text
      expect(text.length, uri).toBeGreaterThan(200)
      expect(text, uri).not.toMatch(/undefined|NaN|\[object/)
    }
    const fha = ((await client.readResource({ uri: 'mortgage://programs/fha' })).contents[0] as { text: string }).text
    expect(fha).toContain('580 or more for 3.5% down')
    expect(fha).toContain('$556,010')
    await expect(client.readResource({ uri: 'mortgage://programs/balloon' })).rejects.toThrow()
  })

  it('gives chat apps a view for the two tools that have one', async () => {
    const { tools } = await client.listTools()
    const views = Object.fromEntries(tools.map((t) => [t.name, (t._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri]))
    expect(views).toEqual({
      estimate_affordability: VIEW_URI, evaluate_home: VIEW_URI,
      compare_scenarios: undefined, find_affordable_places: undefined, project_loan: undefined, get_housing_market_data: undefined,
      project_growth: undefined, plan_loan_payoff: undefined, compare_start_ages: undefined,
    })
    const { contents: [page] } = await client.readResource({ uri: VIEW_URI })
    expect(page).toMatchObject({ uri: VIEW_URI, mimeType: 'text/html;profile=mcp-app', _meta: { ui: { prefersBorder: false } } })
    expect((page as { text: string }).text).toMatch(/^<!doctype html>/)
  })

  it('sends the view what it needs to start from the same answer, out of the model\'s sight', async () => {
    const [estimate, home] = await Promise.all([
      client.callTool({ name: 'estimate_affordability', arguments: { ...BUYER, location: 'Austin, TX', term_years: 15 } }),
      client.callTool({ name: 'evaluate_home', arguments: { ...BUYER, location: '78704', home_price_usd: 410_000, property_tax_annual_usd: 8_200 } }),
    ])
    const given = estimate._meta![VIEW_KEY] as Given
    expect(Object.keys(given).sort()).toEqual(['area', 'market', 'price', 'scenario'])
    expect(given).toMatchObject({ price: null, area: { label: 'Austin, TX' }, scenario: { annualIncome: 110_000, termYears: 15 }, market: { weekOf: SAVED_QUOTE.weekOf, retrieved: '2026-12-27' } })
    expect(evaluate(given.scenario, placeOf(given.area, given.market.insuranceIndex), given.market.byTerm).best!.price)
      .toBeCloseTo((estimate.structuredContent as { max_price_usd: number }).max_price_usd, -1)
    expect(home._meta![VIEW_KEY]).toMatchObject({ price: 410_000, scenario: { propertyTaxPercent: 2 } })
    expect(JSON.stringify(estimate._meta).length).toBeLessThan(4_000)
    expect(JSON.stringify([estimate.content, estimate.structuredContent])).not.toContain('valueIndex')
    const market = await client.callTool({ name: 'get_housing_market_data', arguments: {} })
    expect(market._meta?.[VIEW_KEY]).toBeUndefined()
  })

  it('tells the view which amounts nobody gave, and never makes them up', async () => {
    const given = async (input: object) => (await client.callTool({ name: 'evaluate_home', arguments: { home_price_usd: 450_000, location: 'Denver, CO', ...input } }))._meta![VIEW_KEY] as Given
    expect(await given({})).toMatchObject({ unknown: { income: true, cash: true }, scenario: { annualIncome: 0, cash: 0 } })
    expect(await given({ annual_income_usd: 120_000 })).toMatchObject({ unknown: { income: false, cash: true }, scenario: { annualIncome: 120_000, cash: 0 } })
    expect((await given({ annual_income_usd: 120_000, cash_available_usd: 100_000 })).unknown).toBeUndefined()
  })

  it('says what it does not cover', async () => {
    for (const left of ['second homes', 'rentals', 'multi-unit or manufactured homes', 'refinancing']) expect(client.getInstructions(), left).toContain(left)
  })

  it('offers a ready-made checkup, and completes the location while it is typed', async () => {
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toEqual(['home_buying_checkup'])
    const { messages } = await client.getPrompt({ name: 'home_buying_checkup', arguments: { income: '$120,000', savings: '$70,000', location: 'Austin, TX' } })
    expect((messages[0].content as { text: string }).text).toMatch(/earns \$120,000 .* We are looking in Austin, TX\./s)
    const { completion } = await client.complete({ ref: { type: 'ref/prompt', name: 'home_buying_checkup' }, argument: { name: 'location', value: 'aust' } })
    expect(completion.values).toContain('Austin, TX')
  })
})

describe('estimate_affordability', () => {
  it('answers in words and in numbers, and they agree', async () => {
    const r = await ok('estimate_affordability', { ...BUYER, location: 'Austin, TX' })
    addsUp(r)
    expect(r.data).toMatchObject({ limited_by: 'income', debt_to_income_percent: 36 })
    for (const n of [r.data.max_price_usd, r.data.monthly.total_usd, r.data.cash.total_needed_usd, r.data.loan.loan_amount_usd]) expect(r.text).toContain(money(n))
    expect(r.data.price_levels.map((l: any) => l.max_price_usd)).toEqual([...r.data.price_levels.map((l: any) => l.max_price_usd)].sort((a, b) => a - b))
    expect(r.data.price_levels[0].max_price_usd).toBe(r.data.max_price_usd)
    expect(r.data.what_would_help.length).toBeGreaterThan(4)
    expect(r.data.by_program.find((p: any) => p.loan_program === 'va').unavailable_because).toMatch(/veterans/)
  })

  it('says what it assumed, and stops saying it once told', async () => {
    const bare = await ok('estimate_affordability', { annual_income_usd: 90_000, cash_available_usd: 40_000 })
    const fields = bare.data.assumptions.map((a: any) => a.field)
    expect(fields).toEqual(expect.arrayContaining(['location', 'monthly_debts_usd', 'credit_score', 'term_years', 'interest_rate_percent', 'property_tax_percent', 'home_insurance_annual_usd', 'closing_cost_percent']))
    expect(new Set(fields).size).toBe(fields.length)
    const told = await ok('estimate_affordability', {
      annual_income_usd: 90_000, cash_available_usd: 40_000, first_time_buyer: false, location: 'Ohio', monthly_debts_usd: 0, credit_score: 700, max_debt_to_income_percent: 40, reserve_months: 2, term_years: 30,
      interest_rate_percent: 6.5, home_type: 'house', hoa_monthly_usd: 0, property_tax_percent: 1.5, home_insurance_annual_usd: 1_500, closing_cost_percent: 3,
    })
    expect(told.data.assumptions).toEqual([])
    expect(told.data.loan.interest_rate_percent).toBe(6.5)
  })

  it('takes a request for a VA or USDA loan as a sign the buyer can get one, and says so', async () => {
    const va = await ok('estimate_affordability', { ...BUYER, loan_program: 'va' })
    expect(va.data.loan.loan_program).toBe('va')
    expect(va.data.assumptions).toContainEqual(expect.objectContaining({ field: 'va_benefit', value: 'first_use' }))
    const usda = await ok('estimate_affordability', { ...BUYER, loan_program: 'usda' })
    expect(usda.data.loan.loan_program).toBe('usda')
    expect(usda.data.assumptions).toContainEqual(expect.objectContaining({ field: 'usda_rural_area', value: true }))
  })

  it('points out a conventional loan that gets nearly as far as FHA, and only then', async () => {
    const close = await ok('estimate_affordability', { ...BUYER, credit_score: 700, location: 'Austin, TX' })
    const at = (r: Answer, id: string) => r.data.by_program.find((p: any) => p.loan_program === id).max_price_usd
    expect(at(close, 'conventional') / at(close, 'fha')).toBeGreaterThan(0.97)
    expect(close.data.notes.join()).toContain(`A conventional loan reaches ${money(at(close, 'conventional'))}, nearly as much.`)
    const far = await ok('estimate_affordability', { ...BUYER, credit_score: 640, location: 'Austin, TX' })
    expect(at(far, 'conventional') / at(far, 'fha')).toBeLessThan(0.97)
    expect(far.data.notes.join()).not.toMatch(/nearly as much/)
  })

  it('calls mortgage insurance on a conventional loan our own estimate, wherever it is part of an answer', async () => {
    const estimate = 'Mortgage insurance on a conventional loan is our own estimate here, not a quote.'
    const home = { ...BUYER, home_price_usd: 300_000, location: 'Austin, TX' }
    for (const loan_program of ['conventional', 'fha']) {
      const answers = [
        await ok('estimate_affordability', { ...BUYER, location: 'Austin, TX', loan_program }), await ok('evaluate_home', { ...home, loan_program }),
        await ok('compare_scenarios', { ...home, scenarios: [5, 10].map((down_payment_percent) => ({ label: `${down_payment_percent}% down`, loan_program, down_payment_percent })) }),
      ]
      for (const { text } of answers) {
        expect(text.includes(estimate)).toBe(loan_program === 'conventional')
        expect(text).toMatch(/Our own estimates, where no number was sent: property tax, home insurance, closing costs \(without owner's title insurance\), and what score and down payment do to a conventional loan's rate\. Mortgage insurance on conventional loans is always our own estimate\. Not (a loan offer|loan offers)\.$/)
      }
    }
    // Only where there is some.
    const { data, text } = await ok('estimate_affordability', { ...BUYER, cash_available_usd: 200_000, location: 'Austin, TX', loan_program: 'conventional' })
    expect(data.monthly.mortgage_insurance_usd).toBe(0)
    expect(text).not.toContain(estimate)
    expect((await ok('find_affordable_places', { ...BUYER, states: ['TX'] })).text).toMatch(/Our own estimates, where no number was sent: .+ Not a loan offer\.$/)
    const { contents } = await client.readResource({ uri: 'mortgage://methodology' })
    const guide = (contents[0] as { text: string }).text
    expect(guide).toContain('Mortgage insurance on conventional loans, and what score and down payment do to the rate: our own estimates')
    expect(guide).toContain("- Owner's title insurance, which is optional.")
    expect(guide).toContain("average title fees by state (37 counties far from their state's have their own, and so has the rest of CA, FL, IL, NY and TN)")
    expect(guide).toContain('Someone who pays cash records only the deed')
  })

  it('says where the rate and the closing costs come from, and names only what is in them', async () => {
    const source = ({ data }: Answer, field: string) => data.assumptions.find((a: any) => a.field === field).source
    const area = getArea('austin-tx')!
    const lent = await ok('estimate_affordability', { ...BUYER, location: 'Austin, TX' })
    expect(source(lent, 'interest_rate_percent')).toMatch(/A loan's own rate differs by its kind and, on conventional loans, by our own estimate of what score, down payment, loan size and a condo do/)
    expect(source(lent, 'closing_cost_percent')).toBe(closingSource(area))
    const home = { home_price_usd: 400_000, annual_income_usd: 60_000, cash_available_usd: 500_000, location: 'Austin, TX', loan_program: 'cash' }
    const paid = [await ok('evaluate_home', home), await ok('estimate_affordability', { annual_income_usd: 60_000, cash_available_usd: 300_000, location: 'Austin, TX', loan_program: 'cash' }),
      await ok('compare_scenarios', { ...home, scenarios: [{ label: 'One' }, { label: 'Two', home_price_usd: 390_000 }] })]
    for (const answer of paid) expect(source(answer, 'closing_cost_percent')).toBe(closingSource(area, false))
    expect(closingSource(area, false)).not.toMatch(/lender|prepaid tax/)
  })

  it('shows what FHFA and the Bureau of Labor Statistics want to see: in the instructions, the methodology, the market data and both READMEs', async () => {
    const market = await ok('get_housing_market_data', { location: 'Austin, TX' })
    const { contents } = await client.readResource({ uri: 'mortgage://methodology' })
    const guide = (contents[0] as { text: string }).text
    // Every chat app gets the server's instructions, whichever tool it calls.
    const everywhere = [client.getInstructions()!, ...['README.md', 'mcp-server/README.md'].map((file) => readFileSync(file, 'utf8').replace(/\s+/g, ' '))]
    for (const text of [market.text, market.data.loan_limits.source, guide, ...everywhere]) {
      expect(text).toContain('This product uses FHFA data but is neither endorsed nor certified by FHFA.')
    }
    const vouch = /BLS\.gov cannot vouch for the data or analyses derived from these data after the data have been retrieved from BLS\.gov\./
    for (const text of [market.text, market.data.home_insurance.source, guide]) expect(text).toMatch(new RegExp(`Bureau of Labor Statistics.+retrieved 2026-12-27.+${vouch.source}`))
    for (const text of everywhere) expect(text).toMatch(vouch)
  })

  it('calls the 50% we count to our own, and says what HUD and the VA set', async () => {
    const veteran = { location: 'Austin, TX', annual_income_usd: 130_000, cash_available_usd: 60_000, va_benefit: 'first_use', loan_program: 'va' }
    const high = await ok('estimate_affordability', { ...veteran, max_debt_to_income_percent: 45 })
    expect(high.data).toMatchObject({ loan: { loan_program: 'va' }, debt_to_income_percent: 45 })
    for (const text of [high.text, high.data.notes.join('\n')]) expect(text).toContain("The 50% cap used here is this tool's assumption, not a VA rule.")
    // A home that fits below the VA's own guide of 41% doesn't rest on it.
    const fits = await ok('evaluate_home', { ...veteran, home_price_usd: 380_000 })
    expect(fits.data).toMatchObject({ fits: true, loan: { loan_program: 'va' } })
    expect(fits.data.debt_to_income_percent).toBeLessThan(41)
    expect(fits.text).not.toContain('not a VA rule')
    // Handbook 4000.1, II.A.5.d.viii: where a person approves the loan, 43% at most, or 50% with compensating factors.
    const guide = async (program: string) => ((await client.readResource({ uri: `mortgage://programs/${program}` })).contents[0] as { text: string }).text
    expect(await guide('fha')).toContain("Software often approves more. A loan it doesn't approve can't go above 43%, or 50% with compensating factors. The 50% cap used here is this tool's assumption, not a HUD rule.")
    expect(await guide('fha')).toContain('HUD names no highest debt ratio for loans its software approves.')
    expect(await guide('va')).toContain("41% is the VA's guide, and it names no highest one. The 50% cap used here is this tool's assumption, not a VA rule.")
    expect(readFileSync('README.md', 'utf8').replace(/\s+/g, ' ')).toContain("HUD names a highest debt ratio only for loans its software doesn't approve (43% to 50%), and the VA names none. The 50% used here is an assumption")
  })

  it('never says "nearly as much" of a loan that reaches further, when another kind was asked for', async () => {
    const seen = { conventional: 0, fha: 0 }
    for (const loan_program of ['conventional', 'fha'] as const) for (const location of ['Denver, CO', 'Columbus, OH']) for (const credit_score of [610, 680, 700, 760]) for (const cash_available_usd of [25_000, 50_000, 90_000]) {
      const { data } = await ok('estimate_affordability', { annual_income_usd: 160_000, monthly_debts_usd: 300, cash_available_usd, credit_score, location, loan_program })
      const note = data.notes.find((n: string) => n.includes('nearly as much'))
      if (!note) continue
      seen[loan_program]++
      expect(Number(note.match(/reaches \$([\d,]+)/)[1].replaceAll(',', ''))).toBeLessThanOrEqual(data.max_price_usd)
    }
    expect(Math.min(seen.conventional, seen.fha)).toBeGreaterThan(0)
  })

  it('takes HOA dues out of what is left for the home', async () => {
    const none = await ok('estimate_affordability', { ...BUYER, location: 'Austin, TX' })
    const dues = await ok('estimate_affordability', { ...BUYER, location: 'Austin, TX', hoa_monthly_usd: 400 })
    expect(dues.data.monthly).toMatchObject({ hoa_usd: 400, total_usd: none.data.monthly.total_usd })
    expect(dues.data.max_price_usd).toBeLessThan(none.data.max_price_usd - 40_000)
  })

  it('explains itself when nothing is affordable', async () => {
    const r = await ok('estimate_affordability', { annual_income_usd: 0, cash_available_usd: 0 })
    expect(r.data).toMatchObject({ max_price_usd: 0, limited_by: 'nothing_is_affordable', loan: null, monthly: null, cash: null })
    expect(r.text).toMatch(/No home price works yet/)
  })
})

describe('evaluate_home', () => {
  it('keeps "over your limit" apart from "no lender would"', async () => {
    const over = await ok('evaluate_home', { ...BUYER, home_price_usd: 450_000, location: 'Austin, TX' })
    addsUp(over)
    expect(over.data).toMatchObject({ fits: false, lender_might_approve: true })
    expect(over.text).toMatch(/a lender might still approve it/)
    const far = await ok('evaluate_home', { ...BUYER, home_price_usd: 900_000, location: 'Austin, TX' })
    expect(far.data).toMatchObject({ fits: false, lender_might_approve: false })
    expect(far.text).toMatch(/does not fit/)
    const fine = await ok('evaluate_home', { ...BUYER, home_price_usd: 250_000, location: 'Austin, TX' })
    expect(fine.data).toMatchObject({ fits: true, lender_might_approve: true, problems: [] })
  })

  it('finds the income a home needs, and that income works', async () => {
    const { data } = await ok('evaluate_home', { home_price_usd: 450_000, location: '78704' })
    expect(data).toMatchObject({ fits: null, lender_might_approve: null, problems: [] })
    expect(data.loan.down_payment_percent).toBe(20)
    const { annual_income_usd, cash_usd } = data.what_it_takes
    const again = { home_price_usd: 450_000, location: '78704', down_payment_percent: 20 }
    expect((await ok('evaluate_home', { ...again, annual_income_usd, cash_available_usd: cash_usd })).data.fits).toBe(true)
    expect((await ok('evaluate_home', { ...again, annual_income_usd: annual_income_usd - 50, cash_available_usd: cash_usd })).data.fits).toBe(false)
    expect((await ok('evaluate_home', { ...again, annual_income_usd, cash_available_usd: cash_usd - 50 })).data.fits).toBe(false)
  })

  it('prices a home bought without a loan, whatever is known about the buyer', async () => {
    const at = { home_price_usd: 280_000, location: 'Pima County, AZ', loan_program: 'cash' }
    const known = await ok('evaluate_home', { ...at, annual_income_usd: 22_000, cash_available_usd: 300_000 })
    addsUp(known)
    expect(known.data).toMatchObject({ fits: true, problems: [], over_time: null, what_it_takes: { annual_income_usd: 0, monthly_debts_usd: null, rate_change_percent: null } })
    expect(known.text).toMatch(/^Yes, a \$280,000 home in Pima County, AZ fits, with no loan\./)
    expect(known.data.loan.loan_amount_usd).toBe(0)
    const least = known.data.what_it_takes.cash_usd
    expect(Math.abs(least - known.data.cash.total_needed_usd)).toBeLessThanOrEqual(1)
    for (const some of [{}, { annual_income_usd: 22_000 }, { cash_available_usd: 300_000 }]) {
      const { data, text } = await ok('evaluate_home', { ...at, ...some })
      expect(data).toMatchObject({ fits: null, what_it_takes: { cash_usd: least } })
      expect(text).toContain('cash_available_usd' in some ? 'without a loan, whatever the income' : 'with no loan')
    }
    expect((await ok('evaluate_home', { ...at, cash_available_usd: least })).data.problems).toEqual([])
    expect((await ok('evaluate_home', { ...at, annual_income_usd: 0, cash_available_usd: least - 50 })).data).toMatchObject({ fits: false, what_it_takes: { cash_usd: least } })
  })

  it('says that someone can pay cash when no loan would do', async () => {
    // Nothing to borrow against, but more than enough in the bank.
    const tampa = await ok('evaluate_home', { home_price_usd: 310_000, location: 'Tampa, FL', annual_income_usd: 0, cash_available_usd: 500_000 })
    expect(tampa.data).toMatchObject({ fits: false, lender_might_approve: false })
    const cash = tampa.data.by_program.find((o: any) => o.loan_program === 'cash')
    expect(cash).toMatchObject({ fits: true })
    expect(tampa.text).toMatch(new RegExp(`^This household can buy a \\$310,000 home in Tampa, FL, but only without a loan: paying cash takes ${money(cash.cash_needed_usd).replace('$', '\\$')} in all\\.\n`))
    expect((await ok('evaluate_home', { home_price_usd: 310_000, location: 'Tampa, FL', annual_income_usd: 0, cash_available_usd: cash.cash_needed_usd, loan_program: 'cash' })).data.fits).toBe(true)
    // A dollar less, and it is a plain no.
    expect((await ok('evaluate_home', { home_price_usd: 310_000, location: 'Tampa, FL', annual_income_usd: 0, cash_available_usd: cash.cash_needed_usd - 1 })).text).toMatch(/^No, /)
    // Here a lender could still say yes, because only the household's own limit is in the way.
    const naperville = await ok('evaluate_home', { home_price_usd: 400_000, location: 'Naperville, IL', annual_income_usd: 26_000, cash_available_usd: 450_000 })
    expect(naperville.text).toMatch(/^This household can buy .+ With one it is over their limit of 36% of income, though a lender might still approve it: it passes at 50%\.\n/)
  })

  it('gives the figures of paying cash, not those of a loan that is out of reach', async () => {
    // It said "only without a loan", and then listed the terms of a $5,060 loan.
    const at = { home_price_usd: 450_000, location: 'Austin, TX', annual_income_usd: 24_000 }
    const asked = await ok('evaluate_home', { ...at, cash_available_usd: 5_000_000, loan_program: 'cash' })
    const enough = asked.data.by_program.find((o: any) => o.loan_program === 'cash').cash_needed_usd
    const { data, text } = await ok('evaluate_home', { ...at, cash_available_usd: enough })
    expect(data).toMatchObject({ fits: false, loan: { loan_amount_usd: 0 }, cash: asked.data.cash, monthly: asked.data.monthly })
    expect(text).toMatch(/^This household can buy .+ but only without a loan: paying cash takes /)
    expect(text).toContain('No loan: the whole price is paid at closing.')
    // It does say which loan comes closest, and what that one depends on, as the page does.
    expect(text).toMatch(/\nWith a conventional loan, housing plus debts are \$[\d,]+ a month over 36% of income\.\n/)
    expect(text).toContain('Note: Few lenders make loans under about $50,000.\n')
    // One dollar less. It said "More cash alone is not enough", with the dollar that was missing two lines further down.
    const short = await ok('evaluate_home', { ...at, cash_available_usd: enough - 1 })
    expect(short.text).toContain(`${money(enough)} in cash, to pay for all of it without a loan (send loan_program "cash" and no down payment)`)
    expect(short.text).not.toMatch(/alone is not enough/)
    expect((await ok('evaluate_home', { ...at, cash_available_usd: enough, loan_program: 'cash' })).data.fits).toBe(true)
  })

  it('says "only without a loan" only when no loan would do, with any down payment', async () => {
    // It told everyone who can pay cash so, and left out the loan they had asked about.
    const at = { home_price_usd: 450_000, location: 'Austin, TX', annual_income_usd: 60_000, cash_available_usd: 600_000 }
    const typed = await ok('evaluate_home', { ...at, down_payment_percent: 20 })
    // The page and the view say "Yes, if you pay cash" to the same person.
    expect(typed.text).toMatch(/^No, a \$450,000 home in Austin, TX does not fit with 20% down\. Paying cash works: it takes \$4\d\d,\d{3} in all\.\n/)
    expect(typed.text).toMatch(/Any one of these would make it work: a larger down payment, about \$[\d,]+ \(.+?\); paying cash, without a loan, which takes \$[\d,]+ in all/)
    expect(typed.data).toMatchObject({ fits: false, loan: { loan_amount_usd: 360_000, down_payment_usd: 90_000 } })
    expect(typed.data.problems.join(' ')).toMatch(/a month over 36% of income/)
    expect(typed.data.debt_to_income_percent).toBeGreaterThan(36)
    const better = await ok('evaluate_home', { ...at, down_payment_usd: typed.data.what_it_takes.other_down_payment_usd })
    expect(better.data.fits).toBe(true)
    // The same for someone a lender might still approve, and where no loan takes what was typed.
    const lenient = await ok('evaluate_home', { ...at, annual_income_usd: 90_000, down_payment_percent: 20 })
    expect(lenient.text).toMatch(/^A \$450,000 home in Austin, TX with 20% down is over this household's limit of 36% of income, but a lender might still approve it: it passes at 50%\. Paying cash works: it takes \$4\d\d,\d{3} in all\.\n/)
    const little = await ok('evaluate_home', { ...at, annual_income_usd: 150_000, down_payment_percent: 3 })
    expect(little.text).toMatch(/^No, a \$450,000 home in Austin, TX does not fit with 3% down\. Paying cash works: it takes \$4\d\d,\d{3} in all\.\nNo loan takes 3% down on this home\./)
    // With too little saved for that, it isn't mentioned.
    expect((await ok('evaluate_home', { ...at, cash_available_usd: 300_000, down_payment_percent: 20 })).text).not.toMatch(/paying cash/i)
  })

  it('keeps the loan\'s figures apart from those of paying cash', async () => {
    // One list said "$1,774 a month over 36% of income" and "Housing plus debts: 47.51% of income", which can't both be about one purchase.
    const at = { home_price_usd: 300_000, location: 'Austin, TX', annual_income_usd: 14_000, cash_available_usd: 330_000, down_payment_percent: 20 }
    const { data, text } = await ok('evaluate_home', at)
    const row = data.by_program.find((o: any) => o.loan_program === 'conventional')
    const [, over] = /^Housing plus debts are (\$[\d,]+) a month over 36% of income\.$/.exec(row.problem)!
    expect(data.problems).toEqual([`With a conventional loan, housing plus debts are ${over} a month over 36% of income.`])
    expect(text).toContain(`Housing plus debts: ${data.debt_to_income_percent}% of income when paying cash.`)
    expect(Math.abs(data.debt_to_income_percent - (data.monthly.total_usd * 1200) / 14_000)).toBeLessThan(0.05)
  })

  it('names one total for paying cash wherever it comes up, and that total is enough', async () => {
    // Rounded one way in a sentence and another way in the list, the same purchase came to two amounts.
    for (const [location, home_price_usd] of [['Austin, TX', 300_000], ['Tampa, FL', 287_450], ['Columbus, OH', 193_333], ['Philadelphia, PA', 251_777], ['Brooklyn, NY', 640_901], ['Boise, ID', 415_013]] as const) {
      const at = { home_price_usd, location, annual_income_usd: 0, cash_available_usd: 900_000 }
      const { data, text } = await ok('evaluate_home', at)
      const [, said] = /paying cash takes \$([\d,]+) in all/.exec(text)!
      const total = Number(said.replace(/,/g, ''))
      const listed = data.by_program.find((o: any) => o.loan_program === 'cash').cash_needed_usd
      expect([data.cash.total_needed_usd, listed], location).toEqual([total, total])
      const fits = async (cash_available_usd: number) => (await ok('evaluate_home', { ...at, cash_available_usd, loan_program: 'cash' })).data.fits
      expect([await fits(total), await fits(total - 1)], location).toEqual([true, false])
    }
  })

  it('does not say no to someone who can pay for all of it and left their income out', async () => {
    const at = { home_price_usd: 300_000, location: 'Austin, TX', cash_available_usd: 400_000 }
    for (const [more, reason] of [
      [{ credit_score: 480 }, 'No loan is open at this credit score. FHA loans start at a score of 500, conventional loans at 600.'],
      [{ down_payment_percent: 2 }, 'No loan takes 2% down on this home. The least is $10,500 (3.5%), with an FHA loan.'],
    ] as const) {
      const { data, text } = await ok('evaluate_home', { ...at, ...more })
      expect(data).toMatchObject({ fits: null, problems: [reason], loan: { loan_amount_usd: 0 } })
      expect(text).toMatch(/^This household can buy a \$300,000 home in Austin, TX without a loan, whatever the income: paying cash takes \$[\d,]+ in all\.\n/)
      expect(text).toContain(reason)
      // With too little for that, it is a no, whatever they earn.
      const short = await ok('evaluate_home', { ...at, ...more, cash_available_usd: data.cash.total_needed_usd - 1 })
      expect(short.data.fits).toBe(false)
      // Known to earn nothing: no loan would do, and paying cash still does.
      expect((await ok('evaluate_home', { ...at, ...more, annual_income_usd: 0 })).text).toMatch(/^This household can buy .+ but only without a loan: /)
    }
  })

  it('names the kind of loan that works when another one was asked about', async () => {
    const at = { home_price_usd: 400_000, location: 'Austin, TX', annual_income_usd: 150_000, cash_available_usd: 500_000 }
    const jumbo = await ok('evaluate_home', { ...at, loan_program: 'jumbo' })
    expect(jumbo.text).toMatch(/^No, a \$400,000 home in Austin, TX does not fit with a jumbo loan\. Paying cash works: it takes \$4\d\d,\d{3} in all\.\n/)
    const [, monthly, name] = /Any one of these would make it work: an? .+? loan, at (\$[\d,]+) a month \(send loan_program "(\w+)"\); paying cash/.exec(jumbo.text)!
    const other = await ok('evaluate_home', { ...at, loan_program: name })
    expect(other.data.fits).toBe(true)
    expect(money(other.data.monthly.total_usd)).toBe(monthly)
    // Someone who wants no loan, and has too little for that.
    const cash = await ok('evaluate_home', { ...at, cash_available_usd: 200_000, loan_program: 'cash' })
    expect(cash.text).toMatch(/^No, a \$400,000 home in Austin, TX does not fit without a loan\.\n/)
    expect(cash.text).toMatch(/make it work: an? .+? loan, at \$[\d,]+ a month \(send loan_program "\w+"\); \$[\d,]+ in cash/)
  })

  it('names no income as needed when the savings cover the home and nobody said what they earn', async () => {
    const at = { home_price_usd: 310_000, location: 'Tampa, FL', cash_available_usd: 500_000 }
    const { data, text } = await ok('evaluate_home', at)
    const { data: paid } = await ok('evaluate_home', { ...at, loan_program: 'cash' })
    // It used to suggest a mortgage of $3, which cost $4,000 more at closing than having none.
    expect(data).toMatchObject({ fits: null, loan: { loan_amount_usd: 0, down_payment_usd: 310_000 }, cash: paid.cash })
    expect(text).toMatch(new RegExp(`^This household can buy a \\$310,000 home in Tampa, FL without a loan, whatever the income: paying cash takes ${money(data.cash.total_needed_usd).replace('$', '\\$')} in all\\.\n`))
    expect(text).toMatch(/Housing plus debts would be 36% of an income of \$\d\d,\d{3} a year\./)
    expect(text).not.toMatch(/needs an income|small loan|Few lenders/)
    // With less than that, an income is needed after all.
    expect((await ok('evaluate_home', { ...at, cash_available_usd: data.cash.total_needed_usd - 5_000 })).text).toMatch(/needs an income of \$\d\d,\d{3} a year/)
  })

  it('counts no lender’s limits and costs for a buyer who puts all of it down', async () => {
    const all = { home_price_usd: 400_000, location: 'Naperville, IL', annual_income_usd: 60_000, cash_available_usd: 414_000 }
    const [down, cash] = [await ok('evaluate_home', { ...all, down_payment_percent: 100 }), await ok('evaluate_home', { ...all, loan_program: 'cash' })]
    expect(down.data.fits).toBe(true)
    expect(down.data.cash).toEqual(cash.data.cash)
    expect(down.data.monthly).toEqual(cash.data.monthly)
    expect(down.text).not.toMatch(/[Aa]ll.cash loan|lender/)
    // The same with nothing known about the household. It used to say that each of the loans "takes no income".
    const open = await ok('evaluate_home', { home_price_usd: 380_000, location: 'Columbus, OH', down_payment_percent: 100 })
    const [paid, ...loans] = open.data.by_program.toSorted((a: any) => (a.loan_program === 'cash' ? -1 : 1))
    expect(paid).toMatchObject({ fits: null, problem: null, cash_needed_usd: open.data.cash.total_needed_usd })
    expect(loans).toHaveLength(5)
    for (const p of loans) expect(p).toMatchObject({ fits: false, problem: expect.stringMatching(/nothing to borrow|^For veterans|^Only for homes/) })
    expect(open.text).not.toMatch(/no income/)
  })

  it('names the household’s own limit exactly', async () => {
    const { data, text } = await ok('evaluate_home', { ...BUYER, monthly_debts_usd: 1_016, home_price_usd: 425_000, location: 'Austin, TX', max_debt_to_income_percent: 49.5 })
    // It used to say "over 50% of income" and "it passes at 50%" in one answer.
    expect(data.fits).toBe(false)
    expect(text).toMatch(/over this household's limit of 49\.5% of income, but a lender might still approve it: it passes at 50%/)
    expect(data.problems.join(' ')).toMatch(/a month over 49\.5% of income\./)
  })

  it('says that the insurance estimate reads low for a home far above its neighbors', async () => {
    const at = async (home_price_usd: number) => (await ok('evaluate_home', { home_price_usd, location: 'Miami-Dade County, FL', annual_income_usd: 1_500_000, cash_available_usd: 3_000_000 })).text
    expect(await at(4_000_000)).toContain('The insurance estimate starts from a typical home in Miami-Dade County, FL. A $4,000,000 home is worth far more, so for that one it probably reads low.')
    expect(await at(500_000)).not.toContain('probably reads low')
  })

  it('has the savings of the larger Florida exemption for one county, not for the whole state', async () => {
    const { text, data } = await ok('evaluate_home', { ...BUYER, home_price_usd: 400_000, location: 'Miami-Dade County, FL' })
    const saves = Number(/saves about \$([\d,]+) a year on a typical home here/.exec(text)![1].replace(/,/g, ''))
    // $200,000 more of the price is free of every tax but the schools', so no more than 2% of that.
    expect(saves).toBeGreaterThan(1_500)
    expect(saves).toBeLessThan(4_000)
    expect(data.assumptions).toContainEqual(expect.objectContaining({ field: 'florida_resident', value: false }))
    expect((await ok('evaluate_home', { ...BUYER, home_price_usd: 400_000, location: 'Miami-Dade County, FL', florida_resident: true })).text).not.toMatch(/saves about/)
  })

  it('says which taxes the closing costs count, unless the buyer sent their own figure', async () => {
    const dc = { ...BUYER, home_price_usd: 380_000, location: 'Washington, DC' }
    expect((await ok('evaluate_home', dc)).text).toContain('Closing costs include the recordation tax here')
    expect((await ok('evaluate_home', { ...dc, closing_cost_percent: 3 })).text).not.toContain('recordation')
  })

  it('gives each loan type its own income and cash when neither is known', async () => {
    const home = { home_price_usd: 750_000, location: 'King County, WA' }
    const { data, text } = await ok('evaluate_home', home)
    const row = (id: string) => data.by_program.find((p: any) => p.loan_program === id)
    const [conventional, fha] = [row('conventional'), row('fha')]
    for (const one of [conventional, fha]) expect(one).toMatchObject({ fits: null, problem: null })
    // 20% down against 3.5%: a smaller payment, and much more cash.
    expect(fha.income_needed_usd).toBeGreaterThan(conventional.income_needed_usd + 20_000)
    expect(fha.cash_needed_usd).toBeLessThan(conventional.cash_needed_usd - 80_000)
    expect(row('jumbo')).toMatchObject({ fits: false, problem: `Jumbo loans start above ${money(getArea('king-county-wa')!.conforming)} here.` })
    expect(row('va')).toMatchObject({ fits: false, income_needed_usd: null, cash_needed_usd: null })
    expect(data.what_it_takes).toMatchObject({ annual_income_usd: conventional.income_needed_usd, cash_usd: conventional.cash_needed_usd })
    expect(text).toContain(`FHA loan takes an income of ${money(fha.income_needed_usd)} a year and ${money(fha.cash_needed_usd)} in cash`)
    // Someone with exactly that gets each loan, and $50 less of either is not enough.
    for (const id of ['conventional', 'fha']) {
      const { income_needed_usd: income, cash_needed_usd: cash, down_payment_usd } = row(id)
      const fits = async (a: number, c: number) => (await ok('evaluate_home', { ...home, loan_program: id, down_payment_usd, annual_income_usd: a, cash_available_usd: c })).data.fits
      expect([await fits(income, cash), await fits(income - 50, cash), await fits(income, cash - 50)], id).toEqual([true, false, false])
    }
  })

  it('puts more down when the usual amount leaves the loan over its limit, and says so', async () => {
    // At this price the largest FHA loan covers 95.5%, so the first whole percent that is enough is 5%.
    const price = Math.round(getArea('travis-county-tx')!.fha / 0.955)
    const { data } = await ok('evaluate_home', { home_price_usd: price, location: 'Travis County, TX', loan_program: 'fha' })
    expect(data).toMatchObject({ fits: null, loan: { down_payment_percent: 5, loan_amount_usd: Math.round(price * 0.95) } })
    expect(data.assumptions).toContainEqual(expect.objectContaining({ field: 'down_payment_percent', value: 5, source: expect.stringMatching(/usual 3\.5% is not enough/) }))
  })

  it('says why when no loan can be used for a home', async () => {
    const home = { home_price_usd: 350_000, annual_income_usd: 150_000, cash_available_usd: 90_000, location: 'Travis County, TX' }
    const small = await ok('evaluate_home', { ...home, down_payment_percent: 2 })
    expect(small.data).toMatchObject({ fits: false, lender_might_approve: false, loan: null, problems: ['No loan takes 2% down on this home. The least is $12,250 (3.5%), with an FHA loan.'] })
    expect(small.data.by_program.find((p: any) => p.loan_program === 'conventional').problem).toBe('Needs at least $17,500 down (5%).')
    const score = await ok('evaluate_home', { ...home, credit_score: 480 })
    expect(score.data.problems).toEqual(['No loan is open at this credit score. FHA loans start at a score of 500, conventional loans at 600.'])
    for (const { data } of [small, score]) expect(data.by_program.every((p: any) => p.fits === true || p.problem)).toBe(true)
  })

  it('warns about what the numbers can\'t show', async () => {
    const condo = { home_price_usd: 190_000, annual_income_usd: 95_000, cash_available_usd: 30_000, credit_score: 680, home_type: 'condo', hoa_monthly_usd: 350, location: 'Miami-Dade County, FL' }
    const notes = async (more: object) => (await ok('evaluate_home', { ...condo, ...more })).data.notes.join(' ')
    expect(await notes({ loan_program: 'fha' })).toMatch(/FHA only lends on condos in a building HUD has approved/)
    // Without enough cash for a conventional loan, the answer is to take an FHA loan. That only goes for a building with this approval.
    expect(await notes({ loan_program: 'conventional' })).toMatch(/FHA only lends on condos in a building HUD has approved/)
    // With enough for the loan they ask about, the text names no other.
    expect((await ok('evaluate_home', { ...condo, loan_program: 'conventional', cash_available_usd: 60_000 })).text).not.toMatch(/approved/)
    expect(await notes({ cash_available_usd: 60_000, va_benefit: 'first_use' })).toMatch(/VA only lends on condos .+FHA only lends on condos/)
    // Nobody lends anything to someone who pays for all of it, whichever loan they ask about.
    for (const loan of ['best', 'fha']) for (const income of [25_000, 25_300]) {
      const { data } = await ok('evaluate_home', { ...condo, annual_income_usd: income, monthly_debts_usd: 0, cash_available_usd: 500_000, loan_program: loan })
      expect(data).toMatchObject({ fits: true, loan: { loan_amount_usd: 0 } })
      expect(data.by_program.filter((o: any) => o.fits).map((o: any) => o.loan_program), loan).toEqual(['conventional', 'fha', 'cash'])
      expect(data.notes.join(' '), `${loan}, ${income}`).not.toMatch(/approved/)
    }
    expect(await notes({ home_type: 'house', loan_program: 'fha' })).not.toMatch(/approved/)
    expect(await notes({ home_price_usd: 45_000, loan_program: 'fha' })).toMatch(/Few lenders make loans under about \$50,000/)
    const rural = { home_type: 'house', loan_program: 'usda', location: 'Travis County, TX' }
    expect(await notes(rural)).not.toMatch(/income limit/)
    expect(await notes({ ...rural, annual_income_usd: 140_000 })).toMatch(/USDA's income limit is \$122,800 a year for one to four people, and \$162,100 for five to eight\./)
  })

  it('agrees with project_loan about what is still owed', async () => {
    const { data: { loan, over_time }, text } = await ok('evaluate_home', { ...BUYER, home_price_usd: 300_000, location: 'Travis County, TX', loan_program: 'fha' })
    // Without the fee, the payment doesn't follow from the loan and the rate.
    expect(text).toContain(` and a fee of ${money(loan.financed_fee_usd)} added to the balance.`)
    const { data: { years } } = await ok('project_loan', { loan_amount_usd: loan.loan_amount_usd + loan.financed_fee_usd, interest_rate_percent: loan.interest_rate_percent })
    const owed = (year: number) => years.find((y: any) => y.year === year).balance_usd
    expect(Math.abs(over_time.loan_balance_after_5_years_usd - owed(5))).toBeLessThan(3)
    expect(Math.abs(over_time.loan_balance_after_10_years_usd - owed(10))).toBeLessThan(3)
  })

  it('says when another down payment is all it takes', async () => {
    const home = { ...BUYER, credit_score: 640, home_price_usd: 300_000, location: 'Travis County, TX' }
    const { data, text } = await ok('evaluate_home', { ...home, down_payment_percent: 20 })
    expect(data).toMatchObject({ fits: false, what_it_takes: { other_down_payment_usd: expect.any(Number) } })
    expect(data.what_it_takes.other_down_payment_usd).toBeLessThan(60_000)
    expect((await ok('evaluate_home', { ...home, down_payment_usd: data.what_it_takes.other_down_payment_usd })).data.fits).toBe(true)
    expect(text).toContain(`a smaller down payment, about ${money(data.what_it_takes.other_down_payment_usd)}, with an FHA loan (leave it out and the best one is chosen)`)
    // Where it is the loan that comes closest anyway, that is said already.
    expect((await ok('evaluate_home', { ...home, down_payment_percent: 20, loan_program: 'fha' })).text).toContain(`a smaller down payment, about ${money(data.what_it_takes.other_down_payment_usd)} (leave it out and the best one is chosen)`)
    const free = await ok('evaluate_home', home)
    expect(free.data).toMatchObject({ fits: true, what_it_takes: { other_down_payment_usd: null } })
  })

  it('says how far rates could move, and in which direction', async () => {
    const at = async (price: number) => (await ok('evaluate_home', { ...BUYER, home_price_usd: price, location: 'Austin, TX' }))
    const fine = await at(250_000)
    expect(fine.data.what_it_takes.rate_change_percent).toBeGreaterThan(1)
    expect(fine.text).toMatch(/rates up to [\d.]+ points higher/)
    const over = await at(350_000)
    expect(over.data.what_it_takes.rate_change_percent).toBeLessThan(0)
    expect(over.text).toMatch(/rates [\d.]+ points lower/)
  })

  it('takes a listing\'s tax bill, with a warning where taxes reset at sale', async () => {
    const texas = await ok('evaluate_home', { ...BUYER, home_price_usd: 300_000, location: 'Austin, TX', property_tax_annual_usd: 4_800 })
    expect(texas.data.monthly.property_tax_usd).toBe(400)
    expect(texas.data.notes.join()).not.toMatch(/new owner/)
    const california = await ok('evaluate_home', { ...BUYER, home_price_usd: 300_000, location: 'Fresno, CA', property_tax_annual_usd: 1_200 })
    expect(california.data.notes.join()).toMatch(/tax bill is for a new owner/)
  })

  it('reports when mortgage insurance ends', async () => {
    const rich = { annual_income_usd: 300_000, cash_available_usd: 200_000, home_price_usd: 400_000 }
    const at = async (loan_program: string, down: number) => (await ok('evaluate_home', { ...rich, loan_program, down_payment_percent: down })).data.over_time.mortgage_insurance_ends_after_months
    expect(await at('conventional', 20)).toBe(0)
    expect(await at('conventional', 5)).toBeGreaterThan(60)
    expect(await at('fha', 10)).toBe(132)
    expect(await at('fha', 3.5)).toBeNull()
  })
})

describe('compare_scenarios', () => {
  it('sets paying cash beside a loan', async () => {
    const { data, text } = await ok('compare_scenarios', { home_price_usd: 300_000, location: 'Austin, TX', annual_income_usd: 120_000, cash_available_usd: 400_000, scenarios: [{ label: 'Loan', down_payment_percent: 20 }, { label: 'Cash', loan_program: 'cash' }] })
    expect(data.scenarios[1]).toMatchObject({ loan_amount_usd: 0, interest_rate_percent: 0, term_years: 0, over_stay: { interest_usd: 0 }, fits: true })
    expect(text).toMatch(/- Loan \(.+\): \$[\d,]+ a month with a conventional loan at [\d.]+% for 30 years, \$[\d,]+ at closing \(20% down\)\./)
    expect(text).toMatch(/- Cash \(.+\): \$[\d,]+ a month without a loan, \$3\d\d,\d{3} at closing \(100% down\)\./)
    expect(data.scenarios[1].versus_first.monthly_usd).toBeLessThan(-1_000)
  })

  it('counts homes that only cash can buy, says so, and names the home in every note', async () => {
    const at = { cash_available_usd: 600_000, location: 'Austin, TX' }
    const scenarios = [{ label: '12 Oak St', home_price_usd: 300_000 }, { label: '9 Elm St', home_price_usd: 400_000 }]
    const { data, text } = await ok('compare_scenarios', { ...at, annual_income_usd: 20_000, scenarios })
    expect(data.scenarios).toMatchObject([
      { fits: true, only_in_cash: false, problem: null, loan_program: 'conventional' },
      { fits: false, only_in_cash: true, problem: expect.stringMatching(/^Paying cash works, but no loan does\. Housing plus debts are \$\d+ a month over 36% of income, even before any loan payment\.$/), loan_program: 'cash', loan_amount_usd: 0 },
    ])
    expect(text).toMatch(/- 9 Elm St .+: \$[\d,]+ a month without a loan, .+ Paying cash works, but no loan does\./)
    expect(data.notes.filter((n: string) => /Few lenders/.test(n))).toEqual([expect.stringMatching(/^12 Oak St: Few lenders make loans under about \$50,000\. Paying cash works too: \$[\d,]+ at closing, and \$[\d,]+ a month\.$/)])

    // No income given, and a score no lender takes: the home they can pay for wins, and the other is out of reach.
    const open = await ok('compare_scenarios', { ...at, cash_available_usd: 350_000, credit_score: 480, scenarios })
    expect(open.data.scenarios).toMatchObject([
      { fits: null, only_in_cash: true, problem: expect.stringMatching(/^Paying cash works, whatever the income\. No loan is open at this credit score\./), loan_program: 'cash' },
      { fits: false, only_in_cash: false, problem: expect.stringMatching(/^No loan is open at this credit score\./), loan_program: null },
    ])
    // Asking to pay cash without enough of it looks the same but for this: no, and no loan in it. The tool's own words said they could buy it.
    const poor = await ok('compare_scenarios', { ...at, home_price_usd: 300_000, annual_income_usd: 150_000, cash_available_usd: 40_000, scenarios: [{ label: 'Cash', loan_program: 'cash' }, { label: 'All down', down_payment_percent: 100 }] })
    const refused = { fits: false, only_in_cash: false, loan_program: 'cash', problem: expect.stringMatching(/^Cash is \$26\d,\d{3} short/) }
    expect(poor.data).toMatchObject({ scenarios: [refused, refused], best: null })
    expect(open.data.best).toEqual({ lowest_monthly: '12 Oak St', least_cash_at_closing: '12 Oak St', lowest_net_cost: '12 Oak St' })
  })

  it('measures every option against the first', async () => {
    const { data, text } = await ok('compare_scenarios', {
      home_price_usd: 400_000, years_in_home: 7,
      scenarios: [
        { label: 'No points', interest_rate_percent: 7, down_payment_percent: 20 },
        { label: '1 point', interest_rate_percent: 6.75, points_percent: 1, down_payment_percent: 20 },
        { label: '15 years', term_years: 15, interest_rate_percent: 6.5, down_payment_percent: 20 },
      ],
    })
    const [base, points, short] = data.scenarios
    expect(base.versus_first).toBeNull()
    expect(points.cash_at_closing_usd - base.cash_at_closing_usd).toBe(3_200)
    expect(points.versus_first).toMatchObject({ cash_at_closing_usd: 3_200, monthly_usd: points.monthly_total_usd - base.monthly_total_usd })
    // The first month the saved interest has paid back $3,200, worked out by hand from two balances.
    const cost = (rate: number, months: number) => {
      const r = rate / 1200, pay = (320_000 * r) / (1 - (1 + r) ** -360)
      let owed = 320_000, spent = 0
      for (let m = 0; m < months; m++) { spent += pay; owed = owed * (1 + r) - pay }
      return spent + owed
    }
    let month = 0
    while (3_200 + cost(6.75, month) >= cost(7, month) - 1) month++
    expect(points.versus_first.cheaper_during).toEqual([{ from_month: month, to_month: null }])
    expect(short.over_stay.interest_usd).toBeLessThan(base.over_stay.interest_usd)
    expect(data.best).toEqual({ lowest_monthly: '1 point', least_cash_at_closing: 'No points', lowest_net_cost: '15 years' })
    expect(text).toContain(`cheaper from month ${month} on`)

    // The other way round, the loan without points is ahead at closing and loses its lead that same month.
    const swapped = await ok('compare_scenarios', {
      home_price_usd: 400_000, down_payment_percent: 20, scenarios: [{ label: '1 point', interest_rate_percent: 6.75, points_percent: 1 }, { label: 'No points', interest_rate_percent: 7 }],
    })
    expect(swapped.data.scenarios[1].versus_first.cheaper_during).toEqual([{ from_month: 0, to_month: month - 1 }])
    expect(swapped.text).toContain(`cheaper only until month ${month - 1}`)
  })

  it('refuses a loan nobody makes, even before income and cash are known', async () => {
    const { data } = await ok('compare_scenarios', {
      home_price_usd: 600_000, location: 'Travis County, TX', loan_program: 'fha', scenarios: [{ label: 'least down', down_payment_percent: 3.5 }, { label: '10% down', down_payment_percent: 10 }],
    })
    // By hand: $579,000 against a limit of $571,550.
    expect(data.scenarios.map((s: any) => [s.fits, s.problem])).toEqual([[false, 'The loan is $7,450 over the $571,550 limit.'], [null, null]])
  })

  it('screens a list of homes in different places', async () => {
    const { data } = await ok('compare_scenarios', {
      ...BUYER, max_debt_to_income_percent: 45,
      scenarios: [
        { label: 'Austin', home_price_usd: 380_000, location: 'Austin, TX' },
        { label: 'Akron', home_price_usd: 180_000, location: 'Akron, OH' },
        { label: 'San Jose', home_price_usd: 1_400_000, location: 'San Jose, CA' },
      ],
    })
    expect(data.scenarios.map((s: any) => s.fits)).toEqual([true, true, false])
    expect(data.scenarios[2].problem).toBeTruthy()
    expect(data.best.lowest_monthly).toBe('Akron')
  })

  it('counts points as cash the buyer must have', async () => {
    const shared = { home_price_usd: 300_000, annual_income_usd: 200_000, loan_program: 'conventional', down_payment_percent: 20, interest_rate_percent: 7, closing_cost_percent: 3, reserve_months: 0, location: 'Ohio' }
    const run = async (cash: number) => (await ok('compare_scenarios', { ...shared, cash_available_usd: cash, scenarios: [{ label: 'a' }, { label: 'b', points_percent: 2, interest_rate_percent: 6.5 }] })).data.scenarios
    const need = (await run(1_000_000))[0].cash_at_closing_usd
    const tight = await run(need + 1)
    expect(tight.map((s: any) => s.fits)).toEqual([true, false])
    // Two points on a $240,000 loan are $4,800, and there is $1 to spare.
    expect(tight[1].problem).toBe('Cash is $4,799 short of the down payment, closing costs and points.')
    expect((await run(need + 4_802)).map((s: any) => s.fits)).toEqual([true, true])
  })

  it('lets a slightly smaller down payment pay for the points', async () => {
    const buyer = { home_price_usd: 400_000, annual_income_usd: 150_000, cash_available_usd: 80_000, location: 'Columbus, OH', years_in_home: 15 }
    const scenarios = [{ label: 'No points', interest_rate_percent: 7.125 }, { label: '1 point', interest_rate_percent: 6.75, points_percent: 1 }]
    const { data } = await ok('compare_scenarios', { ...buyer, scenarios })
    const [plain, points] = data.scenarios
    expect([plain.fits, points.fits]).toEqual([true, true])
    expect(points.down_payment_usd).toBeLessThan(plain.down_payment_usd)
    expect(data.best.lowest_net_cost).toBe('1 point')
    // A down payment the buyer named stays as it is, and then the points really are out of reach.
    const named = await ok('compare_scenarios', { ...buyer, down_payment_usd: plain.down_payment_usd, scenarios })
    expect(named.data.scenarios.map((s: any) => s.fits)).toEqual([true, false])
    expect(named.data.scenarios[1].problem).toMatch(/^Cash is \$[\d,]+ short of the down payment, closing costs, points and reserves\.$/)
  })

  it('lists the local costs behind each total', async () => {
    const { data } = await ok('compare_scenarios', { annual_income_usd: 160_000, cash_available_usd: 120_000, location: 'Tampa, FL', home_price_usd: 420_000, scenarios: [{ label: 'a', loan_program: 'fha' }, { label: 'b', loan_program: 'conventional' }] })
    for (const field of ['property_tax_percent', 'home_insurance_annual_usd', 'closing_cost_percent']) expect(data.assumptions.some((a: any) => a.field === field && a.value > 0), field).toBe(true)
  })

  it('adds up the years the buyer plans to stay, not a fixed number', async () => {
    const stay = async (years_in_home: number) => (await ok('compare_scenarios', { home_price_usd: 400_000, down_payment_percent: 20, interest_rate_percent: 6, years_in_home, scenarios: [{ label: 'a' }, { label: 'b', term_years: 15 }] })).data.scenarios[0].over_stay
    // Interest on $320,000 at 6% over the first year and the first five, summed month by month outside this project.
    expect(Math.abs((await stay(1)).interest_usd - 19_093)).toBeLessThan(2)
    expect(Math.abs((await stay(5)).interest_usd - 92_888)).toBeLessThan(2)
    expect((await stay(5)).equity_usd).toBeGreaterThan((await stay(1)).equity_usd)
  })

  it('lets a scenario replace a shared choice made the other way', async () => {
    const { data } = await ok('compare_scenarios', { home_price_usd: 400_000, down_payment_percent: 20, scenarios: [{ label: 'a' }, { label: 'b', down_payment_usd: 100_000 }] })
    expect(data.scenarios.map((s: any) => s.down_payment_usd)).toEqual([80_000, 100_000])
  })

  it('says which options an assumption was used for', async () => {
    const { data } = await ok('compare_scenarios', { home_price_usd: 400_000, scenarios: [{ label: 'Long' }, { label: 'Short', term_years: 15 }] })
    const rates = data.assumptions.filter((a: any) => a.field === 'interest_rate_percent')
    expect(rates.map((a: any) => [a.value, a.applies_to])).toEqual([[7.2, ['Long']], [6.67, ['Short']]])
  })
})

describe('project_loan', () => {
  it('matches the textbook: $300,000 at 6% for 30 years', async () => {
    const { data } = await ok('project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6 })
    // $1,798.65 a month and $347,514.57 of interest, from any amortization table.
    expect(data).toMatchObject({ monthly_principal_and_interest_usd: 1_799, paid_off_after_months: 360, total_interest_usd: 347_515, mortgage_insurance: null, extra_payments: null })
    expect(data.years.at(-1)).toMatchObject({ year: 30, balance_usd: 0 })
  })

  it('shows what extra payments save', async () => {
    const { data } = await ok('project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6, extra_monthly_payment_usd: 300 })
    // By hand: n = -ln(1 - 300000 * .005 / 2098.65) / ln(1.005) = 251.5 months, so $527,811 paid instead of $647,515.
    expect(data.paid_off_after_months).toBe(252)
    expect(data.extra_payments.months_saved).toBe(108)
    expect(Math.abs(data.extra_payments.interest_saved_usd - 119_704)).toBeLessThan(25)
  })

  it('counts from the years that are left on an older loan', async () => {
    const { data } = await ok('project_loan', { loan_amount_usd: 200_000, interest_rate_percent: 6, years_left: 15 })
    // $1,687.71 a month and $103,788 of interest, from any 15-year table.
    expect(data).toMatchObject({ monthly_principal_and_interest_usd: 1_688, paid_off_after_months: 180 })
    expect(Math.abs(data.total_interest_usd - 103_788)).toBeLessThan(3)
  })

  it('pays off the last months of a loan at their own pace', async () => {
    // By hand: 10,000 x 0.005 / (1 - 1.005^-3) and 6,000 x 0.005 / (1 - 1.005^-6). It used to spread both over a year.
    for (const [loan_amount_usd, years_left, months, pay] of [[10_000, 0.25, 3, 3_366.72], [6_000, 0.5, 6, 1_017.57]]) {
      const { data } = await ok('project_loan', { loan_amount_usd, years_left, interest_rate_percent: 6 })
      expect(data).toMatchObject({ monthly_principal_and_interest_usd: Math.round(pay), paid_off_after_months: months })
      expect(Math.abs(data.total_interest_usd - (pay * months - loan_amount_usd))).toBeLessThan(1)
    }
  })

  it('says what it took for granted, and only that', async () => {
    const fields = async (input: object) => (await ok('project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6, ...input }))
    const bare = await fields({ monthly_mortgage_insurance_usd: 150, home_value_usd: 330_000 })
    expect(bare.data.assumptions.map((a: any) => a.field)).toEqual(expect.arrayContaining(['years_left', 'mortgage_insurance_ends']))
    expect(bare.text).toMatch(/\nAssumed: years_left = 30/)
    expect((await fields({ years_left: 20 })).data.assumptions.map((a: any) => a.field)).not.toContain('years_left')
  })

  /** What is left of a loan after some payments, month by month. */
  const owedAfter = (loan: number, percent: number, term: number, payments: number) => {
    const r = percent / 1200, pay = (loan * r) / (1 - (1 + r) ** -term)
    let owed = loan
    for (let m = 0; m < payments; m++) owed = owed * (1 + r) - pay
    return owed
  }

  it('dates the end of insurance on a loan that is already part way', async () => {
    // $400,000 home, $380,000 at 6.8% for 30 years, 42 payments ago. The law ends PMI once the balance is due to reach $312,000.
    let last = 0
    while (owedAfter(380_000, 6.8, 360, last) > 312_000) last++
    const older = { loan_amount_usd: Math.round(owedAfter(380_000, 6.8, 360, 42)), interest_rate_percent: 6.8, years_left: 26.5, payments_made: 42, monthly_mortgage_insurance_usd: 165 }
    const { data, text } = await ok('project_loan', { ...older, home_value_usd: 400_000 })
    expect([older.loan_amount_usd, last - 42, data.mortgage_insurance.ends_after_months]).toEqual([364_686, 97, 97])
    expect(text).toContain('ends after 8 years 1 month')
    // A home worth more today changes the equity, not the insurance.
    const now = await ok('project_loan', { ...older, home_value_usd: 400_000, current_home_value_usd: 480_000 })
    expect(now.data.mortgage_insurance).toEqual(data.mortgage_insurance)
    expect(now.data.years[0].equity_usd - data.years[0].equity_usd).toBe(80_000)
    // FHA counts its 11 years from the first payment.
    expect((await ok('project_loan', { ...older, mortgage_insurance_ends: 'after_11_years' })).data.mortgage_insurance.ends_after_months).toBe(90)
  })

  it('ends insurance halfway through the original loan at the latest', async () => {
    // At 10% with 3% down the balance is still above 78% after 180 payments, so the law's other limit counts.
    expect(owedAfter(291_000, 10, 360, 180)).toBeGreaterThan(234_000)
    const loan = { interest_rate_percent: 10, home_value_usd: 300_000, monthly_mortgage_insurance_usd: 200 }
    expect((await ok('project_loan', { ...loan, loan_amount_usd: 291_000 })).data.mortgage_insurance.ends_after_months).toBe(180)
    const older = { ...loan, loan_amount_usd: Math.round(owedAfter(291_000, 10, 360, 60)), years_left: 25, payments_made: 60 }
    expect((await ok('project_loan', older)).data.mortgage_insurance.ends_after_months).toBe(120)
  })

  it('grows the home only when told to', async () => {
    const loan = { loan_amount_usd: 320_000, interest_rate_percent: 6, home_value_usd: 400_000 }
    const [flat, grown] = [(await ok('project_loan', loan)).data.years, (await ok('project_loan', { ...loan, home_growth_percent: 3 })).data.years]
    flat.forEach((y: any, i: number) => {
      expect(y.equity_usd).toBe(400_000 - y.balance_usd)
      expect(Math.abs(grown[i].equity_usd - y.equity_usd - 400_000 * (1.03 ** y.year - 1)), `year ${y.year}`).toBeLessThan(2)
    })
  })

  it('ends mortgage insurance by each program\'s rule', async () => {
    const loan = { loan_amount_usd: 380_000, interest_rate_percent: 7, home_value_usd: 400_000, monthly_mortgage_insurance_usd: 150 }
    const conventional = (await ok('project_loan', loan)).data.mortgage_insurance
    expect(conventional.can_request_removal_after_months).toBeLessThan(conventional.ends_after_months)
    expect((await ok('project_loan', { ...loan, mortgage_insurance_ends: 'after_11_years' })).data.mortgage_insurance).toMatchObject({ ends_after_months: 132, can_request_removal_after_months: null })
    expect((await ok('project_loan', { ...loan, mortgage_insurance_ends: 'never' })).data.mortgage_insurance.ends_after_months).toBeNull()
  })
})

describe('get_housing_market_data', () => {
  it('gives every figure a source', async () => {
    const { data, text } = await ok('get_housing_market_data', { location: 'Travis County, TX' })
    expect(data.location).toMatchObject({ name: 'Travis County, TX', county: 'Travis County', state: 'TX', county_fips: '48453' })
    for (const block of ['mortgage_rates', 'property_tax', 'home_insurance', 'loan_limits']) expect(data[block], block).toMatchObject({ source: expect.stringMatching(/.{10}/), source_url: expect.stringMatching(/^https:/) })
    expect(data.mortgage_rates).toMatchObject({ week_of: SAVED_QUOTE.weekOf, term_30_years_percent: 7.2 })
    expect(text).toContain(`${data.property_tax.new_buyer_percent}%`)
  })

  it('looks up last year by the calendar, not by the end of its own file', async () => {
    const then = async (weekOf: string) => {
      vi.mocked(getMarket).mockResolvedValueOnce({ ...(await getMarket()), weekOf })
      const { data: { mortgage_rates: r }, text } = await ok('get_housing_market_data', {})
      return { rates: [r.one_year_ago_30_years_percent, r.five_years_ago_30_years_percent], text }
    }
    // Read off fixtures/rates.json by hand: December 2025 and 2021, June 2026 and 2022.
    expect((await then('2026-12-21')).rates).toEqual([6.24, 3.15])
    expect((await then('2027-06-07')).rates).toEqual([6.52, 5.55])
    const later = await then('2028-03-06')
    expect(later.rates[0]).toBeNull()
    expect(later.text).toMatch(/The 30-year average was [\d.]+% five years ago\./)
  })

  it('works for the country, a state, a city and a ZIP code', async () => {
    expect((await ok('get_housing_market_data', {})).data.location).toMatchObject({ name: 'United States', state: null, county: null })
    expect((await ok('get_housing_market_data', { location: 'California' })).data.property_tax.source_url).toMatch(/boe\.ca\.gov/)
    expect((await ok('get_housing_market_data', { location: 'Boise, ID' })).data.location.county).toBe('Ada County')
    expect((await ok('get_housing_market_data', { location: '60614' })).data.location.county).toBe('Cook County')
  })

  const taxIn = async (location: string) => (await ok('get_housing_market_data', { location })).data.property_tax

  it('names where a tax rate comes from, and how it was made', async () => {
    const from = async (place: string, source: RegExp, url: RegExp) => expect(await taxIn(place), place).toMatchObject({ source: expect.stringMatching(source), source_url: expect.stringMatching(url) })
    // Taxes reset at a sale.
    await from('Los Angeles County, CA', /^State tax records/, /boe\.ca\.gov/)
    // Bills run past what the survey counts to. These two are worked out from rates by town, so nobody may take them for the state's own.
    await from('Westchester County, NY', /^Our own calculation from New York State's 2024 tax rates by town \(2023 in Westchester County\)$/, /data\.ny\.gov/)
    await from('Bergen County, NJ', /^Our own calculation from New Jersey's 2025 tax rates by town$/, /nj\.gov/)
    // This city has a rate of its own. The answer once named the Census.
    await from('Falls Church, VA', /^The tax rate the City of Falls Church set for fiscal year 2027$/, /fallschurchva\.gov/)
    // No official rate fits here. The answer once named the state's records.
    for (const place of ['New York County, NY', 'Manhattan, NY', 'Suffolk County, NY']) await from(place, /^Our own rough estimate from the US Census Bureau/, /census\.gov/)
    for (const place of ['Travis County, TX', 'Erie County, NY', 'Atlantic County, NJ', 'Fairfax County, VA', 'Cass County, ND']) await from(place, /^Our own calculation from the US Census Bureau/, /census\.gov/)
    expect((await taxIn('Cass County, ND')).source).toContain('state credit')
  })

  it('has a name, a year and an address for every rate made from official ones', async () => {
    const counties = countyAreas().filter((a) => a.taxBasis === 'official').map((a) => a.label)
    expect(counties.length).toBeGreaterThan(10)
    for (const county of counties) expect(await taxIn(county), county).toMatchObject({ source: expect.stringMatching(/tax rates? .*\b20\d\d\b|\b20\d\d tax rates/), source_url: expect.not.stringContaining('census.gov') })
    // Without an address, a state where taxes reset at a sale would be called the survey's.
    const resets = new Map(countyAreas().filter((a) => a.taxBasis === 'reset').map((a) => [a.state, a.label]))
    expect([...resets.keys()].sort()).toEqual(['AR', 'CA', 'FL', 'MD', 'MI', 'NM', 'OK'])
    for (const county of resets.values()) expect(await taxIn(county), county).toMatchObject({ source: expect.stringMatching(/^State tax records/), source_url: expect.not.stringContaining('census.gov') })
  })

  it('has a town’s own tax in Michigan and Maryland, also for a ZIP code inside it', async () => {
    const [detroit, zip, county] = [await taxIn('Detroit, MI'), await taxIn('48235'), await taxIn('Wayne County, MI')]
    expect(detroit).toMatchObject({ rate_is_for: null, source_url: expect.stringMatching(/michigan\.gov/) })
    expect(detroit.new_buyer_percent).toBeGreaterThan(county.new_buyer_percent)
    expect(zip).toMatchObject({ rate_is_for: 'Detroit', new_buyer_percent: detroit.new_buyer_percent })
    expect((await taxIn('Salisbury, MD')).new_buyer_percent).toBeGreaterThan(1.5 * (await taxIn('Wicomico County, MD')).new_buyer_percent)
  })

  it('says whose figures a place borrows, and when they are only a minimum', async () => {
    const seen = new Set<string>()
    for (const location of ['Austin, TX', '48235', 'Beverly Hills, CA', 'Cudahy, CA', 'Oak Park, IL', 'Wyncote, PA', 'Warren, MI', 'Manhattan, NY', '10021', '10019', 'Suffolk County, NY']) {
      const area = getArea(/^\d/.test(location) ? location : location.toLowerCase().replace(/[^a-z]+/g, '-'))!
      const { data, text } = await ok('get_housing_market_data', { location })
      expect(data.location, location).toMatchObject({ name: area.label, typical_home_value_is_for: area.valueFrom ?? null, typical_home_value_is_a_minimum: area.valueOver ?? false })
      expect(data.property_tax, location).toMatchObject({ rate_is_for: area.taxFrom ?? null, rate_is_a_minimum: area.taxOver ?? false, current_owner_percent_is_for: area.ownerTaxFrom ?? null })
      const range = data.property_tax.rate_range_percent
      expect(range && [range.lowest, range.highest], location).toEqual(area.taxRange?.map((n) => Number(n.toFixed(3))) ?? null)
      if (range) expect(range.lowest <= data.property_tax.new_buyer_percent && data.property_tax.new_buyer_percent <= range.highest, location).toBe(true)
      for (const name of [area.valueFrom, area.taxFrom, area.ownerTaxFrom]) if (name) expect(text, location).toContain(name)
      expect(text.includes('at least')).toBe(area.taxOver === true)
      if (area.taxOver) expect(text, location).toContain(`so the typical rate is at least ${area.tax[0][0].toFixed(2)}%.`)
      const assumed = (await ok('estimate_affordability', { annual_income_usd: 600_000, cash_available_usd: 400_000, location })).data.assumptions.find((a: any) => a.field === 'property_tax_percent')
      expect(assumed.source.includes('the lowest rate that fits'), location).toBe(area.taxOver === true)
      for (const [field, value] of Object.entries(area)) if (value !== undefined && /From$|Over$|Range$/.test(field)) seen.add(field)
    }
    // Every kind came up at least once.
    expect([...seen].sort()).toEqual(['ownerTaxFrom', 'taxFrom', 'taxOver', 'taxRange', 'valueFrom', 'valueOver'])
  })

  it('says "at least" wherever Manhattan\'s tax rate comes up', async () => {
    const LEAST = /^In the Census survey, the typical property tax bill in (Manhattan|New York County), NY, was over \$10,000 a year\. .+ so the typical rate is at least 0\.92%\.$/
    const least = (r: any) => r.data.notes.filter((n: string) => LEAST.test(n)).length
    const rich = { annual_income_usd: 600_000, cash_available_usd: 400_000 }
    const home = { ...rich, location: 'Manhattan, NY' }
    const market = await ok('get_housing_market_data', { location: 'Manhattan, NY' })
    expect(market.data.property_tax).toMatchObject({ new_buyer_percent: 0.92, current_owner_percent: 0.92, rate_is_a_minimum: true })
    expect(market.text).toMatch(/Property tax for a new buyer: at least 0\.92% a year \(\$[\d,]+ at that value\)\. The typical current owner pays at least 0\.92%\./)
    const places = (o: object) => ok('find_affordable_places', { ...rich, states: ['NY'], ...o })
    const found = await places({})
    expect(found.text.split('\n').filter((line: string) => / Property tax at least 0\.92%\.$/.test(line))).toEqual([expect.stringMatching(/^\d+\. New York County, NY: /)])
    for (const r of [market, await ok('estimate_affordability', home), await ok('evaluate_home', { ...home, home_price_usd: 900_000 }), found]) {
      expect(least(r)).toBe(1)
      expect(r.text).toContain('at least 0.92%')
    }
    const assumed = (await ok('estimate_affordability', home)).data.assumptions.find((a: any) => a.field === 'property_tax_percent')
    expect(assumed).toEqual({ field: 'property_tax_percent', value: 0.92, source: 'Estimate for a new buyer in Manhattan, NY, the lowest rate that fits the Census survey' })
    // Not for a tax someone sent, nor for a list without Manhattan, even where it came close.
    const short = await places({ sort_by: 'share_within_reach', limit: 3 })
    expect([short.data.counties_that_match > 3, short.text.includes('New York County')]).toEqual([true, false])
    for (const r of [
      await ok('estimate_affordability', { ...home, property_tax_percent: 1.2 }), await ok('evaluate_home', { ...home, home_price_usd: 900_000, property_tax_annual_usd: 14_000 }),
      await places({ states: ['TX'] }), short,
    ]) expect(least(r)).toBe(0)
  })
})

describe('the name of a place in a sentence', () => {
  it('is "the United States", in every tool', async () => {
    const said = { country: 0, district: 0 }
    for (const place of [{}, { location: 'United States' }, { location: 'DC' }, { location: 'District of Columbia' }]) {
      for (const [name, input] of [
        ['estimate_affordability', BUYER], ['estimate_affordability', { ...BUYER, home_type: 'condo' }], ['evaluate_home', { ...BUYER, home_price_usd: 2_000_000 }],
        ['compare_scenarios', { ...BUYER, home_price_usd: 300_000, scenarios: [{ label: 'A' }, { label: 'B', term_years: 15 }] }], ['get_housing_market_data', {}],
      ] as const) {
        const { text, data } = await ok(name, { ...input, ...place })
        const all = `${text} ${JSON.stringify(data)}`
        expect(all, name).not.toMatch(/\b(?:in|of|for|from|to|at|across) (?:United States|District of Columbia)\b/)
        said.country += all.split('the United States').length - 1
        said.district += all.split('the District of Columbia').length - 1
      }
    }
    expect(said.country).toBeGreaterThan(8)
    expect(said.district).toBeGreaterThan(8)
  })
})

describe('find_affordable_places', () => {
  it('returns places that the other tools then agree with', async () => {
    const { data } = await ok('find_affordable_places', { ...BUYER, states: ['TX', 'Colorado'], limit: 3 })
    expect(data.places).toHaveLength(3)
    for (const p of data.places) {
      expect(p.location).toMatch(/, (TX|CO)$/)
      expect(p.share_within_reach_percent).toBeGreaterThanOrEqual(50)
      expect((await ok('estimate_affordability', { ...BUYER, location: p.location })).data.max_price_usd).toBe(p.max_price_usd)
      const typical = (await ok('evaluate_home', { ...BUYER, location: p.location, home_price_usd: p.typical_home_value_usd })).data
      expect(typical.monthly.total_usd).toBe(p.typical_home_monthly_usd)
      if (p.typical_home_value_usd <= p.max_price_usd) expect(typical.fits).toBe(true)
    }
    const values = data.places.map((p: any) => p.typical_home_value_usd)
    expect(values).toEqual([...values].sort((a, b) => b - a))
  })

  it('says which property tax it used in Florida, and uses the lower one for people who live there', async () => {
    const search = (o: object) => ok('find_affordable_places', { ...BUYER, limit: 3, ...o })
    const [newcomer, resident, texas] = [await search({ states: ['FL'] }), await search({ states: ['FL'], florida_resident: true }), await search({ states: ['TX'] })]
    const says = (r: Answer) => r.data.assumptions.some((a: any) => a.field === 'florida_resident')
    expect([says(newcomer), says(resident), says(texas)]).toEqual([true, false, false])
    expect(newcomer.text).toContain('send florida_resident true')
    expect(resident.text).not.toContain('send florida_resident true')
    expect(resident.data.counties_that_match).toBeGreaterThan(newcomer.data.counties_that_match)
    // Its figures are the ones the other tools give for the same person.
    const [first] = resident.data.places
    expect((await ok('estimate_affordability', { ...BUYER, location: first.location, florida_resident: true })).data.max_price_usd).toBe(first.max_price_usd)
    const home = (florida_resident: boolean) => ok('evaluate_home', { ...BUYER, location: first.location, home_price_usd: first.typical_home_value_usd, florida_resident })
    const rate = ({ data }: Answer) => (data.monthly.property_tax_usd * 1_200) / first.typical_home_value_usd
    const [mine, theirs] = [rate(await home(true)), rate(await home(false))]
    expect(Math.abs(first.property_tax_percent - mine)).toBeLessThan(0.02)
    expect(theirs).toBeGreaterThan(mine + 0.1)
  })

  it('says why it found nothing, and only gives advice that helps', async () => {
    // No income: a lower bar finds nothing either, and a purchase without a loan does.
    const none = { annual_income_usd: 0, cash_available_usd: 400_000, states: ['TX'] }
    const { data, text } = await ok('find_affordable_places', none)
    expect(data).toMatchObject({ counties_that_match: 0, places: [] })
    expect(text).toMatch(/\nNo price works in any of them\. The notes say why\./)
    expect(text).toMatch(/Note: In Harris County, TX: No income to support a loan\. .+ Paying cash works up to \$[\d,]+\. To search for homes to buy without a loan, send loan_program "cash"\./)
    expect(text).not.toContain('Lower min_share_within_reach_percent')
    expect((await ok('find_affordable_places', { ...none, min_share_within_reach_percent: 0 })).data.counties_that_match).toBe(0)
    expect((await ok('find_affordable_places', { ...none, loan_program: 'cash' })).data.counties_that_match).toBeGreaterThan(20)
    // Savings that would only pay for a shed are no reason to search without a loan.
    const thin = await ok('find_affordable_places', { annual_income_usd: 120_000, cash_available_usd: 30_000, down_payment_percent: 1, states: ['CA'] })
    expect(thin.text).toMatch(/That down payment is too small\. .+ With the best down payment, the answer is \$[\d,]+, with an? \w+ loan\.\n/)
    // Too expensive, but not impossible: here the lower bar does help.
    const coast = { annual_income_usd: 60_000, cash_available_usd: 30_000, states: ['CA'] }
    const few = await ok('find_affordable_places', coast)
    expect(few.data.counties_that_match).toBe(0)
    expect(few.text).toContain('Lower min_share_within_reach_percent to see the closest ones.')
    expect((await ok('find_affordable_places', { ...coast, min_share_within_reach_percent: 0 })).data.counties_that_match).toBeGreaterThan(0)
    // Nothing left to search.
    const small = await ok('find_affordable_places', { ...BUYER, states: ['RI'], min_owned_homes: 1_000_000 })
    expect(small.data).toMatchObject({ counties_checked: 0, counties_that_match: 0 })
    expect(small.text).toContain('Lower min_owned_homes to search counties with fewer homes.')
  })

  it('says who can count on a raise that only a larger household can use', async () => {
    const rural = { location: 'Travis County, TX', cash_available_usd: 40_000, monthly_debts_usd: 0, usda_rural_area: true }
    const only = 'In most counties, USDA loans at that income are only for households of five or more'
    const r = await ok('estimate_affordability', { ...rural, annual_income_usd: 118_000 })
    expect(r.data.what_would_help.find((l: { change: string }) => l.change === 'Earn $10,000 more a year')).toMatchObject({ gain_usd: 24_189, because: `${only}.` })
    expect(r.text).toContain(`Earn $10,000 more a year +$24,189 (${only})`)
    expect((await ok('estimate_affordability', { ...rural, annual_income_usd: 105_000 })).text).not.toContain(only)
  })

  it('says who can get a USDA loan that is only named beside the one in use', async () => {
    const rural = { location: 'Tyler, TX', usda_rural_area: true }
    const notes = async (tool: string, more: object) => (await ok(tool, { ...rural, ...more })).data.notes.filter((n: string) => n.includes('USDA'))
    const beside = ["In most counties USDA's income limit is $122,800 a year for one to four people, and $162,100 for five to eight. A smaller household can't get the USDA loan here."]
    // It told everyone who earns $140,000 to take one, and a family of four can't.
    const short = { home_price_usd: 380_000, annual_income_usd: 140_000, cash_available_usd: 35_000, loan_program: 'conventional' }
    expect((await ok('evaluate_home', { ...rural, ...short })).text).toMatch(/would make it work: a USDA loan, at \$[\d,]+ a month/)
    expect(await notes('evaluate_home', short)).toEqual(beside)
    expect(await notes('evaluate_home', { ...short, home_price_usd: 340_000, annual_income_usd: 122_800 })).toEqual([])
    // The same with the income that a USDA loan takes, for someone who didn't give theirs.
    const open = await ok('evaluate_home', { ...rural, home_price_usd: 480_000 })
    expect(open.data.by_program.find((o: any) => o.loan_program === 'usda').income_needed_usd).toBeGreaterThan(122_800)
    expect(open.data.loan.loan_program).toBe('conventional')
    /** The same note with the income that this loan takes. */
    const taking = ({ data }: any) => {
      const { income_needed_usd } = data.by_program.find((o: any) => o.loan_program === 'usda')
      expect(income_needed_usd).toBeGreaterThan(122_800)
      return [beside[0].replace(/A smaller .+/, `With an income of $${income_needed_usd.toLocaleString('en-US')}, a smaller household can't get the USDA loan.`)]
    }
    expect(await notes('evaluate_home', { home_price_usd: 480_000 })).toEqual(taking(open))
    expect(await notes('evaluate_home', { home_price_usd: 300_000 })).toEqual([])
    // With the usual 20% down a USDA loan is for everyone here, and with the least down, as in the list, it isn't.
    const two = { location: 'Austin, TX', home_price_usd: 241_000, credit_score: 560, hoa_monthly_usd: 450, monthly_debts_usd: 1_205 }
    const both = await ok('evaluate_home', { ...rural, ...two })
    expect(both.data.loan.loan_program).toBe('usda')
    expect(Number(/needs an income of \$([\d,]+)/.exec(both.text)![1].replace(',', ''))).toBeLessThan(122_800)
    expect(await notes('evaluate_home', two)).toEqual(taking(both))
    // Where the loan shown is only for some already, that is said once.
    const dear = { home_price_usd: 420_000, loan_program: 'usda' }
    expect(taking(await ok('evaluate_home', { ...rural, ...dear }))).toHaveLength(1)
    expect(await notes('evaluate_home', dear)).toEqual([beside[0].replace(/ A smaller .+/, '')])
    // And in the list of how far each loan goes.
    const saved = { cash_available_usd: 200_000 }
    expect(await notes('estimate_affordability', { ...saved, annual_income_usd: 140_000 })).toEqual(beside)
    expect(await notes('estimate_affordability', { ...saved, annual_income_usd: 120_000 })).toEqual([])
    // Also when the loan they asked for gives nothing: the answer still names what the others do.
    const jumbo = { annual_income_usd: 130_000, cash_available_usd: 15_000, loan_program: 'jumbo' }
    const none = await ok('estimate_affordability', { ...rural, ...jumbo })
    expect(none.data.max_price_usd).toBe(0)
    expect(none.text).toMatch(/With any loan type allowed, the answer is \$[\d,]+, with a USDA loan\./)
    expect(await notes('estimate_affordability', jumbo)).toEqual(beside)
    // The loan in use has a note of its own, and one is enough.
    const used = await notes('evaluate_home', { home_price_usd: 380_000, annual_income_usd: 140_000, cash_available_usd: 35_000 })
    expect(used).toHaveLength(1)
    expect(used[0]).toMatch(/for five to eight\. For a smaller household /)
  })

  it('says nothing about lenders to someone who borrows nothing', async () => {
    // One purchase in ten without a loan came with "FHA approval above a 43% debt ratio depends on the lender's software", or one of these.
    const LENDERS = /above a 43% debt ratio|debt ratios above 41%|sets its own jumbo terms|pricing fees waived|Few lenders/
    const saver = { location: 'Austin, TX', annual_income_usd: 30_000, cash_available_usd: 900_000, first_time_buyer: true, reserve_months: 0, max_debt_to_income_percent: 50 }
    const none = [
      await ok('estimate_affordability', saver),
      await ok('estimate_affordability', { ...saver, first_time_buyer: false, credit_score: 550, max_debt_to_income_percent: 36 }),
      await ok('evaluate_home', { ...saver, annual_income_usd: 14_000, home_price_usd: 380_000, va_benefit: 'first_use', loan_program: 'va' }),
      await ok('evaluate_home', { ...saver, annual_income_usd: 18_000, home_price_usd: 380_000, loan_program: 'conventional' }),
    ]
    for (const { text, data } of none) {
      expect(data.loan.loan_amount_usd, text).toBe(0)
      expect(data.debt_to_income_percent, text).toBeGreaterThan(30)
      expect(text).not.toMatch(LENDERS)
      // The data also has every other kind of loan, with the income it takes: for an FHA loan that is at 50%. Without a rate the row is a purchase in cash.
      const fha = data.by_program?.find((o: any) => o.loan_program === 'fha')
      const lent = Boolean(fha?.income_needed_usd && fha.interest_rate_percent)
      expect(data.notes.filter((n: string) => LENDERS.test(n)), text).toEqual(lent ? [expect.stringMatching(/not a HUD rule\.$/)] : [])
    }
    const two = await ok('compare_scenarios', { ...saver, annual_income_usd: 18_000, scenarios: [{ label: 'A', home_price_usd: 380_000, loan_program: 'conventional' }, { label: 'B', home_price_usd: 380_000, loan_program: 'cash' }] })
    expect(two.data.scenarios.map((o: any) => o.loan_amount_usd)).toEqual([0, 0])
    expect(`${two.text} ${two.data.notes.join(' ')}`).not.toMatch(LENDERS)
    // Someone who does borrow still hears about it.
    const loan = { location: 'Austin, TX', annual_income_usd: 130_000, cash_available_usd: 60_000, first_time_buyer: true, loan_program: 'conventional', home_price_usd: 380_000 }
    for (const { data } of [
      await ok('estimate_affordability', { ...loan, home_price_usd: undefined }), await ok('evaluate_home', loan),
      await ok('compare_scenarios', { ...loan, home_price_usd: undefined, loan_program: undefined, scenarios: [{ label: 'A', home_price_usd: 380_000, loan_program: 'conventional' }, { label: 'B', home_price_usd: 380_000, loan_program: 'cash' }] }),
    ]) expect(data.notes.join(' ')).toMatch(/pricing fees waived/)
    // No loan at this household's own limit. One might still be approved, by the 50% that is our assumption and not HUD's.
    const might = await ok('evaluate_home', { location: 'Chicago, IL', annual_income_usd: 34_000, cash_available_usd: 1_060_000, monthly_debts_usd: 550, credit_score: 630, loan_program: 'fha', home_price_usd: 430_000 })
    expect(might.data).toMatchObject({ fits: false, lender_might_approve: true, loan: { loan_amount_usd: 0 } })
    expect(might.data.notes.join(' ')).toMatch(/The 50% cap used here is this tool's assumption, not a HUD rule\./)
  })

  it('says that the 50% for FHA loans is our assumption wherever an answer rests on it, and nowhere else', async () => {
    const said = ({ text, data }: any) => [text, data.notes.join('\n')].map((t: string) => t.split(/50% cap used here is this tool's assumption, not a HUD rule/).length - 1)
    // "A lender might still approve it: it passes at 50%." Only an FHA loan does, at this score, while the purchase shown is in cash.
    const condo = { location: 'Los Angeles, CA', annual_income_usd: 18_092, cash_available_usd: 831_528, monthly_debts_usd: 350, credit_score: 597, first_time_buyer: true, home_type: 'condo', home_price_usd: 251_233 }
    const might = await ok('evaluate_home', condo)
    expect(might.data).toMatchObject({ lender_might_approve: true, loan: { loan_amount_usd: 0 } })
    expect(might.text).toContain('a lender might still approve it: it passes at 50%')
    expect(said(might), might.text).toEqual([1, 1])
    // A better score doesn't change that. A conventional loan that passes is another matter.
    expect(said(await ok('evaluate_home', { ...condo, credit_score: 760 }))).toEqual([1, 1])
    const other = await ok('evaluate_home', { location: 'Austin, TX', annual_income_usd: 130_000, cash_available_usd: 150_000, credit_score: 780, loan_program: 'conventional', home_price_usd: 560_000 })
    expect(other.data).toMatchObject({ fits: false, lender_might_approve: true, loan: { loan_program: 'conventional' } })
    expect(said(other), other.text).toEqual([0, 0])
    // Once, also where the loan that comes closest and the one that a lender might approve are both above 43%.
    const both = await ok('evaluate_home', { location: 'Austin, TX', annual_income_usd: 90_000, cash_available_usd: 80_000, monthly_debts_usd: 400, credit_score: 590, max_debt_to_income_percent: 44, home_price_usd: 385_000 })
    expect(both.data).toMatchObject({ fits: false, lender_might_approve: true, loan: { loan_program: 'fha' } })
    expect(both.data.debt_to_income_percent).toBeGreaterThan(44)
    expect(said(both), both.text).toEqual([1, 1])
    // The prices at 43% and 50% of income, beside the one at this household's own limit.
    const buyer = { location: 'Austin, TX', annual_income_usd: 130_000, cash_available_usd: 90_000, monthly_debts_usd: 400, credit_score: 680 }
    const levels = await ok('estimate_affordability', buyer)
    expect(levels.data).toMatchObject({ loan: { loan_program: 'fha' }, debt_to_income_percent: 36 })
    expect(said(levels), levels.text).toEqual([1, 1])
    expect(said(await ok('estimate_affordability', { ...buyer, loan_program: 'conventional' }))).toEqual([0, 0])
    // Every price in the list of loans, also one that another loan beats, and what a raise would add.
    const half = { location: 'Austin, TX', max_debt_to_income_percent: 50 }
    const list = await ok('estimate_affordability', { ...half, annual_income_usd: 120_000, cash_available_usd: 150_000, monthly_debts_usd: 1_000 })
    expect(list.data.loan.loan_program).toBe('conventional')
    expect(said(list), list.text).toEqual([1, 1])
    const raise = await ok('estimate_affordability', { ...half, annual_income_usd: 30_000, cash_available_usd: 900_000, credit_score: 550, reserve_months: 0 })
    expect(raise.data).toMatchObject({ loan: { loan_amount_usd: 0 }, what_would_help: expect.arrayContaining([expect.objectContaining({ change: 'Earn $10,000 more a year', gain_usd: expect.any(Number) })]) })
    expect(said(raise), raise.text).toEqual([1, 1])
    // "With any loan type allowed, the answer is $263,004, with an FHA loan."
    const low = { annual_income_usd: 60_000, cash_available_usd: 40_000, monthly_debts_usd: 245, credit_score: 580, loan_program: 'conventional' }
    expect(said(await ok('estimate_affordability', { ...half, ...low }))).toEqual([1, 1])
    expect(said(await ok('estimate_affordability', { ...half, ...low, max_debt_to_income_percent: 43 }))).toEqual([0, 0])
    // And a loan that only a sentence gives a price for: "With the best one the most is $2,283,320, with an FHA loan."
    const family = await ok('estimate_affordability', { location: 'Tyler, TX', annual_income_usd: 148_000, cash_available_usd: 1_900_000, credit_score: 564, reserve_months: 0, usda_rural_area: true, loan_program: 'usda', down_payment_percent: 0, max_debt_to_income_percent: 47 })
    expect(family.text).toMatch(/For a smaller household no loan works with this down payment\. With the best one the most is \$[\d,]+, with an FHA loan\./)
    expect(said(family), family.text).toEqual([1, 1])
    // A loan that fits beside a cheaper one, and one that takes another down payment.
    const beside = await ok('evaluate_home', { ...half, annual_income_usd: 120_000, cash_available_usd: 120_000, monthly_debts_usd: 1_000, home_price_usd: 470_000 })
    expect(beside.data).toMatchObject({ fits: true, loan: { loan_program: 'conventional' } })
    expect(said(beside), beside.text).toEqual([1, 1])
    const more = { location: 'Austin, TX', annual_income_usd: 90_000, cash_available_usd: 60_000, monthly_debts_usd: 600, credit_score: 590, home_price_usd: 350_000, down_payment_percent: 3 }
    const typed = await ok('evaluate_home', { ...more, max_debt_to_income_percent: 50 })
    expect(typed.text).toMatch(/This would make it work: a larger down payment, about \$12,250, with an FHA loan \(/)
    expect(said(typed), typed.text).toEqual([1, 1])
    // A list of what each loan takes, for someone who didn't say what they have saved. The FHA one is at their own 45%.
    const savings = await ok('evaluate_home', { location: 'Brooklyn, NY', annual_income_usd: 62_647, monthly_debts_usd: 700, credit_score: 620, max_debt_to_income_percent: 45, home_price_usd: 280_000 })
    expect(savings.data.by_program).toContainEqual(expect.objectContaining({ loan_program: 'fha', fits: null }))
    expect(savings.text).toMatch(/FHA loan takes \$[\d,]+ in cash/)
    expect(said(savings), savings.text).toEqual([1, 1])
    // Nobody said what they earn, so there is no debt ratio. Too little cash is all that stands in the way.
    const unknown = await ok('evaluate_home', { location: 'Austin, TX', cash_available_usd: 20_000, credit_score: 590, home_price_usd: 350_000, down_payment_percent: 10, loan_program: 'fha' })
    expect(unknown.data).toMatchObject({ fits: false, lender_might_approve: null })
    expect(said(unknown), unknown.text).toEqual([0, 0])
    // The data also names the least income for an FHA loan, which is at their own 45%. The text has no price or income that rests on one.
    const dear = { location: 'Austin, TX', cash_available_usd: 200_000, credit_score: 780, down_payment_percent: 20 }
    const income = await ok('evaluate_home', { ...dear, annual_income_usd: 100_000, monthly_debts_usd: 500, max_debt_to_income_percent: 45, home_price_usd: 480_000 })
    expect(income.data.by_program).toContainEqual(expect.objectContaining({ loan_program: 'fha', fits: false, income_needed_usd: expect.any(Number) }))
    expect(said(income), income.text).toEqual([0, 1])
    // Here no loan is anywhere near. That the FHA one would take 90% of their income is no use to anyone.
    const far = await ok('evaluate_home', { ...dear, annual_income_usd: 60_000, monthly_debts_usd: 245, max_debt_to_income_percent: 36, home_price_usd: 600_000 })
    expect(far.data).toMatchObject({ fits: false, lender_might_approve: false, loan: { loan_program: 'conventional' } })
    expect(said(far), far.text).toEqual([0, 0])
    // In a search it is about the prices found. With this little saved, no payment comes near 43% of income, whatever the limit.
    const search = (o: object) => ok('find_affordable_places', { credit_score: 640, states: ['OH'], min_share_within_reach_percent: 30, max_debt_to_income_percent: 50, ...o })
    expect(said(await search({ annual_income_usd: 55_000, cash_available_usd: 40_000 }))).toEqual([1, 1])
    expect(said(await search({ annual_income_usd: 55_000, cash_available_usd: 40_000, max_debt_to_income_percent: 43 }))).toEqual([0, 0])
    const thin = await search({ annual_income_usd: 90_000, cash_available_usd: 25_000 })
    expect(thin.data.counties_that_match).toBeGreaterThan(5)
    expect(said(thin), thin.text).toEqual([0, 0])
    // Someone who asked for an FHA loan and does better without one. Property tax alone takes more than half of what they earn.
    const saver = { cash_available_usd: 1_500_000, loan_program: 'fha' }
    const outright = await search({ ...saver, annual_income_usd: 5_000 })
    expect(outright.data.counties_that_match).toBeGreaterThan(0)
    expect(said(outright), outright.text).toEqual([0, 0])
    // With $1,000 a month, a typical home can still take a small loan. It is "about $500 a month" because that is 50% of it.
    const small = await search({ ...saver, annual_income_usd: 12_000 })
    expect(small.text).toContain(', about $500 a month.')
    expect(said(small), small.text).toEqual([1, 1])
    // And where it finds none, about the answer for the largest county.
    const none = await search(low)
    expect(none.text).toMatch(/Note: In Cuyahoga County, OH: .+ the answer is \$[\d,]+, with an FHA loan\.\n/)
    expect(said(none), none.text).toEqual([1, 1])
  })

  it('says in a search what the loan behind the nearest answer depends on', async () => {
    const condo = await ok('find_affordable_places', { home_type: 'condo', annual_income_usd: 60_000, cash_available_usd: 40_000, credit_score: 580, loan_program: 'conventional', states: ['OH'] })
    expect(condo.data.counties_that_match).toBe(0)
    expect(condo.text).toMatch(/the answer is \$[\d,]+, with an FHA loan\.\n/)
    expect(condo.data.notes.filter((n: string) => /approved/.test(n))).toEqual(['FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'])
    const rural = await ok('find_affordable_places', { annual_income_usd: 140_000, cash_available_usd: 20_000, credit_score: 640, usda_rural_area: true, loan_program: 'jumbo', states: ['VT'] })
    expect(rural.text).toMatch(/the answer is \$[\d,]+, with a USDA loan\.\n/)
    expect(rural.data.notes.filter((n: string) => /household/.test(n))).toEqual([expect.stringMatching(/for five to eight\. A smaller household can't get the USDA loan here\.$/)])
    // Without any income only a purchase without a loan is left, and that needs no approval.
    const saver = await ok('find_affordable_places', { home_type: 'condo', annual_income_usd: 0, cash_available_usd: 400_000, states: ['TX'] })
    expect(saver.text).toMatch(/Note: In Harris County, TX: No income to support a loan\. .+ Paying cash works up to \$[\d,]+\./)
    expect(saver.data.notes.filter((n: string) => /approved/.test(n))).toEqual([])
    // Right at 41% nothing is above 41%.
    const veteran = { annual_income_usd: 110_000, cash_available_usd: 150_000, monthly_debts_usd: 300, va_benefit: 'first_use', loan_program: 'va', states: ['TX'] }
    const harder = async (limit: number) => (await ok('find_affordable_places', { ...veteran, max_debt_to_income_percent: limit })).data.notes.filter((n: string) => /VA lenders look harder/.test(n)).length
    expect([await harder(41), await harder(42)]).toEqual([0, 1])
    // Where there are prices, one sentence covers all of them.
    const found = await ok('find_affordable_places', { home_type: 'condo', annual_income_usd: 90_000, cash_available_usd: 40_000, states: ['OH'] })
    expect(found.data.counties_that_match).toBeGreaterThan(5)
    expect(found.data.notes.filter((n: string) => /approved/.test(n))).toEqual([expect.stringMatching(/^FHA and VA loans only work for condos in approved buildings\./)])
  })

  it('leaves no condition for later: following its advice brings up none that it kept quiet', async () => {
    const CONDITION: Record<string, RegExp> = { fha: /FHA only lends on condos/, va: /VA only lends on condos/, usda: /USDA's income limit is \$122,800/ }
    const RATIO: Record<string, [above: number, note: RegExp]> = { fha: [43, /The 50% cap used here is this tool's assumption/], va: [41, /VA lenders look harder at debt ratios above 41%/] }
    let [followed, other, inCash, within, ratios] = [0, 0, 0, 0, 0]
    const households = fc.record({
      location: fc.constantFrom('Austin, TX', 'Tyler, TX', 'Los Angeles, CA', 'Miami, FL', 'Chicago, IL'), rural: fc.boolean(),
      monthly_debts_usd: fc.constantFrom(0, 300, 1_500), credit_score: fc.constantFrom(560, 610, 680, 760), va_benefit: fc.constantFrom('none', 'none', 'first_use'), max_debt_to_income_percent: fc.constantFrom(36, 45, 50),
      home_price_usd: fc.integer({ min: 15, max: 60 }).map((n) => n * 10_000), down: fc.constantFrom({}, {}, { down_payment_percent: 3 }, { down_payment_percent: 20 }),
      // Next to the price: a fifth of it a year or so, and either a part of it saved or more than all of it.
      earns: fc.integer({ min: 8, max: 35 }), saved: fc.oneof(fc.integer({ min: 4, max: 30 }), fc.integer({ min: 103, max: 150 })),
    })
    await fc.assert(fc.asyncProperty(households, async ({ rural, down, earns, saved, ...rest }) => {
      const part = (percent: number) => Math.round((rest.home_price_usd * percent) / 100)
      const asked = { ...rest, ...down, annual_income_usd: part(earns), cash_available_usd: part(saved), ...(rural ? { usda_rural_area: true } : { home_type: 'condo', hoa_monthly_usd: 250 }) }
      const { data, text } = await ok('evaluate_home', asked)
      const t = data.what_it_takes
      // For a home that fits, these are how far they could go.
      const advice = [
        ...(t.annual_income_usd !== null && data.fits === t.annual_income_usd < asked.annual_income_usd ? [{ annual_income_usd: t.annual_income_usd }] : []),
        ...(t.cash_usd !== null && data.fits === t.cash_usd < asked.cash_available_usd ? [{ cash_available_usd: t.cash_usd }] : []),
        ...(t.monthly_debts_usd !== null && data.fits === t.monthly_debts_usd > asked.monthly_debts_usd ? [{ monthly_debts_usd: t.monthly_debts_usd }] : []),
        ...(t.other_down_payment_usd !== null ? [{ down_payment_usd: t.other_down_payment_usd, down_payment_percent: undefined }] : []),
      ]
      for (const change of advice) {
        const then = (await ok('evaluate_home', { ...asked, ...change })).data
        const id = then.loan.loan_program
        if (!then.fits || !then.loan.loan_amount_usd) continue
        const has = (note: RegExp) => { for (const said of [text, data.notes.join(' ')]) expect(said, `${JSON.stringify(asked)}, then ${JSON.stringify(change)}: ${id}`).toMatch(note) }
        if (then.debt_to_income_percent > (RATIO[id]?.[0] ?? Infinity)) { ratios++; has(RATIO[id][1]) }
        if (rural ? id !== 'usda' || (change.annual_income_usd ?? asked.annual_income_usd) <= 122_800 : id !== 'fha' && id !== 'va') continue
        has(CONDITION[id])
        if (data.fits) { within++; continue }
        followed++
        if (data.loan?.loan_program !== id) other++
        if (data.loan?.loan_amount_usd === 0) inCash++
      }
    }), runs(1_200))
    expect(followed).toBeGreaterThan(200)
    expect(other).toBeGreaterThan(15)
    expect(inCash).toBeGreaterThan(3)
    expect(within).toBeGreaterThan(100)
    expect(ratios).toBeGreaterThan(300)
  })

  it('leaves none out of what a first home would take either', async () => {
    const CONDITION: Record<string, RegExp> = { fha: /FHA only lends on condos/, va: /VA only lends on condos/, usda: /USDA's income limit is \$122,800/ }
    const seen = { nothing: 0, little: 0, usda: 0, ratio: 0 }
    const starters = fc.record({
      location: fc.constantFrom('Cleveland, OH', 'Austin, TX', 'Tyler, TX', 'Miami, FL'), rural: fc.boolean(), va_benefit: fc.constantFrom('none', 'none', 'first_use'),
      monthly_debts_usd: fc.constantFrom(0, 300, 900, 1_500), credit_score: fc.constantFrom(560, 610, 700, 760), max_debt_to_income_percent: fc.constantFrom(36, 45, 50),
      down: fc.constantFrom({}, {}, { down_payment_percent: 3 }, { down_payment_percent: 10 }), hoa_monthly_usd: fc.constantFrom(100, 300, 500),
      earns: fc.oneof(fc.integer({ min: 5, max: 60 }), fc.integer({ min: 123, max: 160 })), saved: fc.integer({ min: 0, max: 30 }),
    })
    await fc.assert(fc.asyncProperty(starters, async ({ rural, down, earns, saved, hoa_monthly_usd, ...rest }) => {
      const asked = { ...rest, ...down, annual_income_usd: earns * 1_000, cash_available_usd: saved * 1_000, ...(rural ? { usda_rural_area: true } : { home_type: 'condo', hoa_monthly_usd }) }
      const { data, text } = await ok('estimate_affordability', asked)
      const start = /A \$100,000 home here would take ([^\n]+?)\.(\s|$)/.exec(text)?.[1]
      if (!start) return
      const amount = (pattern: RegExp) => { const found = pattern.exec(start)?.[1]; return found ? [Number(found.replace(/,/g, ''))] : [] }
      const changes = [
        ...amount(/\$([\d,]+) a year/).map((n) => ({ annual_income_usd: n })), ...amount(/\$([\d,]+) saved(?! to pay)/).map((n) => ({ cash_available_usd: n })),
        ...amount(/debts of \$([\d,]+) a month/).map((n) => ({ monthly_debts_usd: n })),
      ]
      for (const change of changes) {
        const then = (await ok('evaluate_home', { ...asked, ...change, home_price_usd: 100_000 })).data
        expect(then.fits, `${text}\n${JSON.stringify({ asked, change })}`).toBe(true)
        if (!then.loan.loan_amount_usd) continue
        const id = then.loan.loan_program
        const has = (note: RegExp) => { for (const said of [text, data.notes.join(' ')]) expect(said, `${JSON.stringify(asked)}, then ${JSON.stringify(change)}: ${id}`).toMatch(note) }
        if (id === 'fha' && then.debt_to_income_percent > 43) { seen.ratio++; has(/The 50% cap used here is this tool's assumption/) }
        const income = 'annual_income_usd' in change ? change.annual_income_usd! : asked.annual_income_usd
        if (rural ? id !== 'usda' || income <= 122_800 : id !== 'fha' && id !== 'va') continue
        has(CONDITION[id])
        seen[data.max_price_usd ? 'little' : 'nothing']++
        if (rural) seen.usda++
      }
    }), runs(700))
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(12)
  })

  it('says what the loan behind another down payment depends on', async () => {
    // "With the best down payment, the answer is $238,032": an FHA loan, and no word about the building it takes.
    const FHA = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    const condo = { location: 'Austin, TX', annual_income_usd: 90_000, cash_available_usd: 30_000, home_type: 'condo', hoa_monthly_usd: 250, down_payment_percent: 3 }
    const about = ({ text, data }: any) => [text.split(FHA).length - 1, data.notes.filter((n: string) => n.includes(FHA)).length]
    const most = await ok('estimate_affordability', condo)
    expect(most.text).toMatch(/With the best down payment, the answer is \$[\d,]+, with an FHA loan\./)
    const home = await ok('evaluate_home', { ...condo, home_price_usd: 200_000 })
    expect(home.text).toMatch(/The least is \$7,000 \(3\.5%\), with an FHA loan\.\nThis would make it work: a larger down payment, about \$7,000, with an FHA loan \(/)
    const both = await ok('compare_scenarios', { ...condo, scenarios: [{ label: 'A', home_price_usd: 200_000 }, { label: 'B', home_price_usd: 210_000 }] })
    // A loan that takes the 20% they typed, but not with this little cash. With less down it is an FHA loan.
    const less = await ok('evaluate_home', { ...condo, home_price_usd: 200_000, down_payment_percent: 20, credit_score: 590 })
    for (const r of [most, home, both, less]) expect(about(r), r.text).toEqual([1, 1])
    // Where the loan in use is another one.
    const other = await ok('evaluate_home', { location: 'Chicago, IL', annual_income_usd: 171_000, monthly_debts_usd: 700, cash_available_usd: 52_000, credit_score: 600, home_type: 'condo', down_payment_percent: 40, home_price_usd: 280_000 })
    expect(other.data).toMatchObject({ fits: false, loan: { loan_program: 'conventional' }, what_it_takes: { other_down_payment_usd: expect.any(Number) } })
    expect(about(other), other.text).toEqual([1, 1])
    for (const home_type of ['house', 'townhouse']) expect(about(await ok('evaluate_home', { ...condo, home_type, home_price_usd: 200_000 }))).toEqual([0, 0])
    // A USDA loan closes to a smaller household, and what that one would get is an FHA loan, for a condo.
    const rural = await ok('estimate_affordability', { location: 'Tyler, TX', annual_income_usd: 130_000, cash_available_usd: 60_000, credit_score: 700, home_type: 'condo', hoa_monthly_usd: 250, loan_program: 'usda', down_payment_percent: 0 })
    expect(rural.text).toMatch(/For a smaller household no loan works with this down payment\. With the best one the most is \$[\d,]+, with an FHA loan\./)
    expect(about(rural)).toEqual([1, 1])
    // Also where nobody typed a down payment.
    const any = { location: 'Tyler, TX', annual_income_usd: 130_000, cash_available_usd: 60_000, credit_score: 700, home_type: 'condo', hoa_monthly_usd: 250, home_price_usd: 300_000 }
    const smaller = await ok('evaluate_home', { ...any, loan_program: 'usda' })
    const pair = await ok('compare_scenarios', { ...any, scenarios: [{ label: 'A', loan_program: 'usda' }, { label: 'B', loan_program: 'conventional' }] })
    for (const r of [smaller, pair]) {
      expect(r.text).toMatch(/For a smaller household an FHA loan works, at \$[\d,]+ a month\./)
      expect(about(r), r.text).toEqual([1, 1])
    }
    // And where only cash works, while no loan takes the down payment: "The least is $1,295 (3.5%), with an FHA loan."
    const poor = { location: 'Austin, TX', annual_income_usd: 6_000, cash_available_usd: 60_000, home_type: 'condo', hoa_monthly_usd: 100, home_price_usd: 37_000 }
    for (const down_payment_percent of [0, 20]) {
      const alone = await ok('evaluate_home', { ...poor, down_payment_percent })
      const beside = await ok('compare_scenarios', { ...poor, scenarios: [{ label: 'A', down_payment_percent }, { label: 'B', down_payment_percent: 30 }] })
      expect(alone.text).toContain('but only without a loan')
      for (const r of [alone, beside]) {
        expect(/The least is \$[\d,]+ \(3\.5%\), with an FHA loan\./.test(r.text), r.text).toBe(!down_payment_percent)
        expect(about(r), r.text).toEqual(down_payment_percent ? [0, 0] : [1, 1])
      }
    }
    // The loan that comes closest, at this score, is an FHA loan. One tool says what income would get it, the other only shows the purchase without a loan.
    const score = { ...poor, credit_score: 590, down_payment_percent: 20 }
    const alone = await ok('evaluate_home', score)
    expect(alone.text).toMatch(/\nWith an FHA loan, housing plus debts are .+ an income of \$[\d,]+ a year\.\n/s)
    expect(about(alone), alone.text).toEqual([1, 1])
    const beside = await ok('compare_scenarios', { ...score, scenarios: [{ label: 'A' }, { label: 'B', down_payment_percent: 30 }] })
    expect(beside.data.scenarios).toMatchObject([{ only_in_cash: true, loan_program: 'cash' }, { only_in_cash: true, loan_program: 'cash' }])
    expect(about(beside), beside.text).toEqual([0, 0])
    // "A lender might still approve it": only an FHA loan, while the purchase shown is in cash.
    const might = await ok('evaluate_home', { location: 'Los Angeles, CA', home_type: 'condo', hoa_monthly_usd: 450, annual_income_usd: 36_000, cash_available_usd: 600_000, monthly_debts_usd: 300, credit_score: 590, home_price_usd: 400_000 })
    expect(might.data).toMatchObject({ lender_might_approve: true, loan: { loan_amount_usd: 0 } })
    expect(about(might), might.text).toEqual([1, 1])
    // What a smaller household has to earn, where the income named only gets a larger one its loan.
    const family = await ok('evaluate_home', { location: 'Tyler, TX', annual_income_usd: 36_000, cash_available_usd: 300_000, monthly_debts_usd: 2_500, credit_score: 610, usda_rural_area: true, home_price_usd: 240_000, down_payment_percent: 5 })
    expect(family.data.loan.loan_amount_usd).toBe(0)
    expect(family.data.notes.filter((n: string) => /household/.test(n))).toEqual([expect.stringMatching(/for five to eight\. For a smaller household this home takes an income of \$[\d,]+ a year\.$/)])
  })

  it('has the conditions of every loan in the data, and in the text those of the loans it names', async () => {
    const FHA = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    const condo = { location: 'Tyler, TX', home_price_usd: 300_000, annual_income_usd: 130_000, cash_available_usd: 60_000, home_type: 'condo', hoa_monthly_usd: 300, credit_score: 640 }
    const one = await ok('evaluate_home', { ...condo, loan_program: 'conventional' })
    expect(one.data.fits).toBe(true)
    // The data said that an FHA loan fits as well, and nothing about the building.
    expect(one.data.by_program.find((o: any) => o.loan_program === 'fha').fits).toBe(true)
    expect(one.data.notes.filter((n: string) => n === FHA)).toHaveLength(1)
    expect(one.text).not.toContain('FHA')
    const any = await ok('evaluate_home', condo)
    expect(any.data.notes.join(' ').split(FHA)).toHaveLength(2)
    expect(any.text.split(FHA)).toHaveLength(2)
    // A loan that gives nothing at this score, next to one that does.
    const low = { location: 'Austin, TX', annual_income_usd: 90_000, cash_available_usd: 60_000, credit_score: 590, loan_program: 'conventional', home_type: 'condo', hoa_monthly_usd: 300 }
    const none = await ok('estimate_affordability', low)
    expect(none.data.max_price_usd).toBe(0)
    expect(none.text).toMatch(/FHA loan \$[\d,]+/)
    expect(none.data.notes).toContain(FHA)
  })

  it('has nothing to say about a loan that is no way to buy the home', async () => {
    const about = (r: any) => r.data.notes.filter((n: string) => /approved|USDA/.test(n))
    const row = (r: any, id: string) => r.data.by_program.find((o: any) => o.loan_program === id)
    // At 45% of income, where USDA stops at 41%.
    const rural = { location: 'Tyler, TX', usda_rural_area: true, annual_income_usd: 140_000, cash_available_usd: 200_000, max_debt_to_income_percent: 45 }
    const top = (await ok('estimate_affordability', rural)).data
    expect(top.loan.loan_program).not.toBe('usda')
    const dear = await ok('evaluate_home', { ...rural, home_price_usd: top.max_price_usd })
    expect([dear.data.fits, row(dear, 'usda').fits]).toEqual([true, false])
    expect(about(dear)).toEqual([])
    // With 3% down, which FHA doesn't take.
    const condo = { location: 'Austin, TX', annual_income_usd: 110_000, cash_available_usd: 60_000, home_type: 'condo', hoa_monthly_usd: 200 }
    const three = { ...condo, first_time_buyer: true, down_payment_percent: 3 }
    const small = await ok('estimate_affordability', { ...three, annual_income_usd: 180_000, cash_available_usd: 90_000, credit_score: 780 })
    expect([small.data.loan.loan_program, row(small, 'fha').max_price_usd]).toEqual(['conventional', 0])
    expect(about(small)).toEqual([])
    // Unless it is what one of the changes on offer counts on. "Let the best down payment be chosen" makes it an FHA loan here.
    const better = await ok('estimate_affordability', three)
    expect([better.data.loan.loan_program, row(better, 'fha').max_price_usd]).toEqual(['conventional', 0])
    expect((await ok('estimate_affordability', { ...three, down_payment_percent: undefined })).data.loan.loan_program).toBe('fha')
    expect(about(better)).toEqual([expect.stringMatching(/^FHA only lends on condos/)])
    // And with savings that pay for all of it, whichever loan is asked about.
    const rich = await ok('estimate_affordability', { ...condo, annual_income_usd: 25_000, cash_available_usd: 600_000 })
    expect(rich.data.loan.loan_amount_usd).toBe(0)
    expect(row(rich, 'fha').max_price_usd).toBeGreaterThan(100_000)
    expect(about(rich)).toEqual([])
  })

  it('asks for the price and what comes with it, and not for all their savings, where no loan is needed', async () => {
    // A dollar or two over the highest price still fits, by half a cent. "At least $500,000 in cash", it said there.
    const rich = { location: 'Austin, TX', annual_income_usd: 20_000, cash_available_usd: 500_000 }
    const top = (await ok('estimate_affordability', rich)).data.max_price_usd
    let over = 0
    for (const more of [0, 1, 2]) {
      const { data, text } = await ok('evaluate_home', { ...rich, home_price_usd: top + more })
      if (!data.fits) continue
      if (more) over++
      expect(data.loan.loan_amount_usd).toBe(0)
      expect(data.what_it_takes).toMatchObject({ rate_change_percent: null })
      expect(Math.abs(data.what_it_takes.cash_usd - data.cash.total_needed_usd), text).toBeLessThanOrEqual(1)
    }
    expect(over).toBeGreaterThan(0)
  })

  it('leaves a smaller household\'s income alone when it had to fill in the savings', async () => {
    // "For a smaller household no income is enough on its own", it said, above an FHA loan that this very income is enough for.
    const r = await ok('evaluate_home', { location: 'Travis County, TX', usda_rural_area: true, home_price_usd: 420_000, annual_income_usd: 150_000 })
    expect(r.text).toMatch(/needs \$[\d,]+ in cash, with a USDA loan\./)
    expect(r.data.notes.join(' ')).toMatch(/USDA's income limit is \$122,800 a year for one to four people, and \$162,100 for five to eight\.(?! For a smaller)/)
  })

  it('says when its prices count on a USDA loan that a smaller household can\'t get', async () => {
    const rural = { cash_available_usd: 30_000, states: ['TX'], limit: 1 }
    const note = async (more: object) => (await ok('find_affordable_places', { ...rural, ...more })).data.notes.find((n: string) => /USDA/.test(n))
    expect(await note({ annual_income_usd: 140_000, usda_rural_area: true })).toMatch(/A smaller household can't get the USDA loan that some of these prices count on: send usda_rural_area false for theirs\.$/)
    expect(await note({ annual_income_usd: 140_000, loan_program: 'usda' })).toMatch(/send usda_rural_area false and another loan_program for theirs\.$/)
    // Under the lower limit, or without that loan, there is nothing to say.
    expect(await note({ annual_income_usd: 120_000, usda_rural_area: true })).toBeUndefined()
    expect(await note({ annual_income_usd: 140_000 })).toBeUndefined()
  })

  it('finds more places for a richer buyer, and more with a lower bar', async () => {
    const count = async (o: object) => (await ok('find_affordable_places', { ...BUYER, limit: 1, ...o })).data.counties_that_match
    const plain = await count({})
    expect(await count({ annual_income_usd: 160_000, cash_available_usd: 100_000 })).toBeGreaterThan(plain)
    expect(await count({ min_share_within_reach_percent: 30 })).toBeGreaterThan(plain)
    expect(await count({ annual_income_usd: 0, cash_available_usd: 0 })).toBe(0)
  })
})

describe('mistakes an agent can fix', () => {
  const wrong: [string, string, Record<string, unknown>, RegExp][] = [
    ['a rate sent as a fraction', 'evaluate_home', { home_price_usd: 400_000, interest_rate_percent: 0.065 }, /enter 6\.5, not 0\.065/],
    ['a misspelled field', 'evaluate_home', { home_price_usd: 400_000, rate: 6.5 }, /rate/],
    ['a missing field', 'estimate_affordability', { annual_income_usd: 100_000 }, /cash_available_usd/],
    ['text for a number', 'estimate_affordability', { annual_income_usd: '$120k', cash_available_usd: 50_000 }, /annual_income_usd/],
    ['a term nobody offers', 'estimate_affordability', { ...BUYER, term_years: 25 }, /term_years/],
    ['two down payments', 'evaluate_home', { home_price_usd: 400_000, down_payment_percent: 20, down_payment_usd: 80_000 }, /not both/],
    ['a tax bill sent as a percent', 'evaluate_home', { home_price_usd: 300_000, property_tax_annual_usd: 1.8 }, /for a whole year, in dollars.*send property_tax_percent/],
    ['an insurance bill sent as a percent', 'estimate_affordability', { ...BUYER, home_insurance_annual_usd: 1.2 }, /home_insurance_annual_usd.*for a whole year, in dollars.*at least \$25/],
    ['a tax bill larger than any', 'evaluate_home', { home_price_usd: 300_000, property_tax_annual_usd: 400_000 }, /\$400,000 can't be right for a \$300,000 home/],
    ['two tax figures', 'evaluate_home', { home_price_usd: 400_000, property_tax_percent: 1, property_tax_annual_usd: 4_000 }, /not both/],
    ['a down payment over the price', 'evaluate_home', { home_price_usd: 400_000, down_payment_usd: 500_000 }, /more than home_price_usd/],
    ['a town in many states', 'evaluate_home', { home_price_usd: 400_000, location: 'Springfield' }, /Springfield, MO.*Springfield, MA/],
    ['a place that does not exist', 'get_housing_market_data', { location: 'Zzyzxville' }, /No US place matches/],
    ['a ZIP code with no homes', 'get_housing_market_data', { location: '78701-0001x' }, /Send|Did you mean/],
    ['points without a rate', 'compare_scenarios', { home_price_usd: 400_000, scenarios: [{ label: 'a' }, { label: 'b', points_percent: 1 }] }, /b: send interest_rate_percent/],
    ['a scenario without a price', 'compare_scenarios', { scenarios: [{ label: 'a' }, { label: 'b' }] }, /a: send home_price_usd/],
    ['two scenarios with one name', 'compare_scenarios', { home_price_usd: 400_000, scenarios: [{ label: 'a' }, { label: 'a' }] }, /own label/],
    ['a bad place inside a scenario', 'compare_scenarios', { home_price_usd: 400_000, scenarios: [{ label: 'a' }, { label: 'b', location: 'Springfield' }] }, /^b: "Springfield"/],
    ['insurance with no value', 'project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6, monthly_mortgage_insurance_usd: 100 }, /home_value_usd/],
    ['insurance that should have ended', 'project_loan', { loan_amount_usd: 364_686, interest_rate_percent: 6.8, home_value_usd: 480_000, monthly_mortgage_insurance_usd: 165 }, /already down to 76%.*when it was bought as home_value_usd/s],
    ['FHA insurance past its 11 years', 'project_loan', { loan_amount_usd: 200_000, interest_rate_percent: 6, monthly_mortgage_insurance_usd: 90, mortgage_insurance_ends: 'after_11_years', payments_made: 140 }, /has ended.*payments_made/s],
    ['growth sent as a fraction', 'project_loan', { loan_amount_usd: 300_000, interest_rate_percent: 6, home_growth_percent: 0.04 }, /home_growth_percent.*For 4%, enter 4, not 0\.04/s],
    ['points sent as a fraction', 'compare_scenarios', { home_price_usd: 400_000, scenarios: [{ label: 'a' }, { label: 'b', points_percent: 0.01, interest_rate_percent: 6.5 }] }, /points_percent.*For 1%, enter 1, not 0\.01/s],
    ['a made-up state', 'find_affordable_places', { ...BUYER, states: ['Texarkana'] }, /not a US state/],
  ]
  it.each(wrong)('%s', async (_, tool, input, message) => {
    const r = await call(tool, input)
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(message)
    expect(r.text.length).toBeLessThan(700)
  })
})

describe('a failure that is not the agent\'s fault', () => {
  it('says so without leaking details', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getMarket).mockRejectedValueOnce(new Error('connect ECONNREFUSED /private/path'))
    const r = await call('estimate_affordability', BUYER)
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/problem on the server, not with the input/)
    expect(r.text).not.toMatch(/ECONNREFUSED|private/)
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })
})

describe('the tools never contradict each other', () => {
  it('add up the cash in whole dollars that are enough', () => {
    const cash = { down: 10_000, closing: 500.3, toClose: 10_500.3, reserves: 1_000.1, total: 11_500.4 }
    expect(cashBlock({ cash } as Parameters<typeof cashBlock>[0]))
      .toEqual({ down_payment_usd: 10_000, closing_costs_usd: 501, due_at_closing_usd: 10_501, reserves_usd: 1_000, total_needed_usd: 11_501 })
  })
  // With freq 1 this library never picks the value at all.
  const optional = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined, freq: 2 })
  const buyers = fc.record({
    // Two in three earn little, and many of those have saved enough to need no loan.
    annual_income_usd: fc.oneof(fc.integer({ min: 0, max: 40_000 }), fc.integer({ min: 0, max: 60_000 }), fc.integer({ min: 0, max: 600_000 })), cash_available_usd: fc.integer({ min: 0, max: 900_000 }),
    monthly_debts_usd: optional(fc.integer({ min: 0, max: 3_000 })), credit_score: optional(fc.integer({ min: 480, max: 850 })),
    first_time_buyer: optional(fc.boolean()), va_benefit: optional(fc.constantFrom('none', 'first_use', 'later_use', 'fee_exempt')),
    usda_rural_area: optional(fc.boolean()), home_type: optional(fc.constantFrom('house', 'townhouse', 'condo')),
    location: optional(fc.constantFrom('Austin, TX', '33139', 'Brooklyn, NY', 'Honolulu, HI', 'Vermont', 'Baltimore, MD', 'San Francisco, CA', '15904')),
    max_debt_to_income_percent: optional(fc.integer({ min: 25, max: 50 })), reserve_months: optional(fc.integer({ min: 0, max: 12 })),
    term_years: optional(fc.constantFrom(10, 15, 20, 30)), interest_rate_percent: optional(fc.integer({ min: 30, max: 90 }).map((n) => n / 10)),
    hoa_monthly_usd: optional(fc.integer({ min: 0, max: 800 })), loan_program: optional(fc.constantFrom('best', 'conventional', 'fha', 'va', 'usda', 'jumbo', 'cash')),
  }).map((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)))

  it('the highest price fits, and a slightly higher one does not', async () => {
    let [checked, withoutLoan] = [0, 0]
    const back = { works: 0, short: 0 }
    const tried = new Set<string>()
    await fc.assert(fc.asyncProperty(buyers, async (buyer) => {
      Object.keys(buyer).forEach((k) => tried.add(k))
      const top = await ok('estimate_affordability', buyer)
      if (top.data.max_price_usd < 5_000) return
      checked++
      if (top.data.loan.loan_amount_usd === 0 && buyer.loan_program !== 'cash') withoutLoan++
      addsUp(top)
      const at = { ...buyer, loan_program: top.data.loan.loan_program }
      const same = await ok('evaluate_home', { ...at, home_price_usd: top.data.max_price_usd })
      expect(same.data.fits, `${JSON.stringify(buyer)} at ${top.data.max_price_usd}: ${same.text}`).toBe(true)
      addsUp(same)
      for (const row of same.data.by_program) if (row.fits) expect(row.cash_needed_usd, `${row.loan_program}: ${JSON.stringify(buyer)}`).toBeLessThanOrEqual(buyer.cash_available_usd as number)
      // Every purchase it shows, sent back with the down payment it showed. One in four was "$1 short".
      const again = async ({ data: { loan } }: Answer) => (loan.loan_amount_usd === 0 ? null : (await ok('evaluate_home', { ...at, loan_program: loan.loan_program, home_price_usd: loan.home_price_usd, down_payment_usd: loan.down_payment_usd })).data.fits)
      const highest = await again(top)
      if (highest !== null) back[highest ? 'works' : 'short']++
      // At the very top there is now and then less than a dollar of room. Then no other whole amount may do either.
      if (highest === false) for (const by of [-2, -1, 1, 2]) {
        const { loan } = top.data
        const near = await ok('evaluate_home', { ...at, loan_program: loan.loan_program, home_price_usd: loan.home_price_usd, down_payment_usd: loan.down_payment_usd + by })
        expect(near.data.fits, `$${by} more down: ${JSON.stringify({ buyer, loan })}`).toBe(false)
      }
      // A cheaper home can take less than the smallest jumbo loan.
      if (at.loan_program !== 'jumbo') {
        const cheaper = await ok('evaluate_home', { ...at, home_price_usd: Math.round(top.data.max_price_usd * 0.93) })
        expect(cheaper.data.fits, JSON.stringify(buyer)).toBe(true)
        expect(await again(cheaper), JSON.stringify({ buyer, loan: cheaper.data.loan })).not.toBe(false)
      }
      const dearer = Math.ceil(top.data.max_price_usd * 1.002) + 60
      const more = await ok('evaluate_home', { ...buyer, home_price_usd: dearer })
      if (buyer.loan_program !== undefined || !more.data.by_program.find((p: any) => p.loan_program === 'cash').fits) expect(more.data.fits, JSON.stringify(buyer)).toBe(false)
      const both = await ok('compare_scenarios', { ...buyer, scenarios: [{ label: 'highest', home_price_usd: top.data.max_price_usd, loan_program: at.loan_program }, { label: 'dearer', home_price_usd: dearer }] })
      expect(both.data.scenarios.map((s: any) => s.fits), `side by side: ${JSON.stringify(buyer)}`).toEqual([true, more.data.fits])
    }), {
      ...runs(250),
      // They ask about FHA loans and need none.
      examples: [[{ annual_income_usd: 47_679, cash_available_usd: 737_392, hoa_monthly_usd: 610, loan_program: 'fha' }], [{ annual_income_usd: 35_235, cash_available_usd: 805_062, location: '33139', loan_program: 'fha' }]],
    })
    expect(checked).toBeGreaterThan(60)
    expect(back.works).toBeGreaterThan(back.short * 4)
    expect(withoutLoan).toBeGreaterThan(5)
    expect(tried.size).toBe(15)
  })
})

describe('the example in mcp-server/README.md', () => {
  it('is what the tool answers', async () => {
    // It showed a price for weeks that the calculator no longer gave.
    const [, input, week, shown] = readFileSync('mcp-server/README.md', 'utf8').match(/`estimate_affordability` with `(\{.+?\})`\s+answers, with rates for the week of ([^:]+):\s+```\n([\s\S]+?)\n```/)!
    expect(week).toBe(new Date(SAVED_QUOTE.weekOf).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }))
    const { text } = await ok('estimate_affordability', JSON.parse(input))
    expect(text.split('\n').slice(0, shown.split('\n').length).join('\n')).toBe(shown)
  })
})

describe('the web address', () => {
  const post = (headers: Record<string, string> = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  it('lets agents and known hosts in, and other web pages not', async () => {
    const { POST, GET } = await import('@/app/api/mcp/route')
    const send = async (headers?: Record<string, string>) => (await POST(new Request(`${SITE}/api/mcp`, post(headers)))).status
    expect(await send()).toBe(200)
    expect(await send({ origin: SITE })).toBe(200)
    expect(await send({ origin: 'https://claude.ai' })).toBe(200)
    expect(await send({ origin: 'https://evil.example' })).toBe(403)
    expect((await GET(new Request(`${SITE}/api/mcp`))).status).toBe(405)
  })
  it('takes a few calls at once, but no endless list and no endless text', async () => {
    const { POST } = await import('@/app/api/mcp/route')
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    const send = async (body: string) => {
      const r = await POST(new Request(`${SITE}/api/mcp`, { method: 'POST', headers, body }))
      return { status: r.status, text: await r.text() }
    }
    const list = (n: number) => JSON.stringify(Array.from({ length: n }, (_, id) => ({ jsonrpc: '2.0', id, method: 'resources/read', params: { uri: VIEW_URI } })))
    // Every read of the view is 600 KB. Two thousand of them in one request once took the server down.
    expect(await send(list(11))).toMatchObject({ status: 400, text: expect.stringContaining('at most 10 calls') })
    expect((await send(list(2))).text).not.toContain('at most 10 calls')
    expect((await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(300_000) } }))).status).toBe(413)
    expect((await send('{')).status).toBe(400)
    expect((await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).status).toBe(200)
  })
})
