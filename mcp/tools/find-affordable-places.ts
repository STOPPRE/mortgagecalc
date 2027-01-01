import * as z from 'zod'
import { annualTax, countsHousehold, evaluate, evaluateHome, explain, FIRST_HOME, HOUSEHOLD, leastTax, placeOf, reachIn } from '@/engine'
import { countyAreas, STATES } from '@/server/places'
import { Fixable, ratioNotes, round, understand } from '../context'
import { budget, buyer, costs, loan, place } from '../inputs'
import { footer, footerOf, money, percent, usd, words, WORKED_OUT } from '../outputs'
import { calculator } from '../tool'

const { home_type } = place
const { property_tax_percent: _tax, home_insurance_annual_usd: _insurance, ...otherCosts } = costs

export const findAffordablePlaces = calculator({
  name: 'find_affordable_places',
  title: 'Find counties a budget can reach',
  description: 'Searches all 3,221 US counties for places where a household can afford a home. For each county it works out the highest price the household can pay with that county\'s taxes, insurance and loan limits, '
    + 'and the share of existing homes worth that much or less. By default it lists the counties with the highest home values where at least half of homes are within reach. '
    + 'Use it for "where could we afford to live", "which Texas counties fit our budget" or "how far would our money go elsewhere". For one known place, use estimate_affordability.',
  input: z.strictObject({
    ...buyer, home_type, ...budget, ...loan, ...otherCosts,
    states: z.array(z.string().min(2).max(30)).max(52).optional().describe('Only these states, as codes or names: ["TX", "Colorado"]. Default: all'),
    min_share_within_reach_percent: z.number().min(0).max(100).optional().describe('Leave out counties where a smaller share of homes is affordable. Default 50'),
    min_owned_homes: z.int().min(0).max(1_000_000).optional().describe('Leave out counties with fewer owner-occupied homes. Default 10000'),
    sort_by: z.enum(['typical_home_value', 'share_within_reach']).optional().describe('Highest first. Default "typical_home_value"'),
    limit: z.int().min(1).max(50).optional().describe('Counties to return. Default 10'),
  }),
  output: z.object({
    counties_checked: z.number(), counties_that_match: z.number(),
    places: z.array(z.object({
      location: z.string().describe('Works as the location of every other tool'), max_price_usd: usd, typical_home_value_usd: usd,
      share_within_reach_percent: percent, typical_home_monthly_usd: z.number().describe('Full monthly cost of a home at the typical value').nullable(), property_tax_percent: percent,
    })),
    ...footer,
  }),
  live: true,
  async run(input) {
    const { states = [], min_share_within_reach_percent: minShare = 50, min_owned_homes: minHomes = 10_000, sort_by: sort = 'typical_home_value', limit = 10, ...purchase } = input
    const codes = states.map((text) => {
      const found = STATES.find((s) => s.code === text.trim().toUpperCase() || s.name.toLowerCase() === text.trim().toLowerCase())
      if (!found?.code) throw new Fixable(`"${text}" is not a US state. Send two-letter codes, such as "TX".`)
      return found.code
    })
    const c = await understand(purchase)
    c.assumptions = c.assumptions.filter((a) => a.field !== 'location')
    const homes = (values: number[]) => values.reduce((a, b) => a + b, 0)
    const areas = countyAreas(codes).filter((a) => a.medianValue !== null && homes(a.values) >= minHomes)
    const all = reachIn(c.scenario, areas, c.market.byTerm, c.market.insuranceIndex)
    const match = all.filter((r) => r.price > 0 && r.share * 100 >= minShare)
    match.sort((a, b) => (sort === 'share_within_reach' ? b.share - a.share || b.typical! - a.typical! : b.typical! - a.typical!))
    /** The loans that the prices and the monthly costs count on. */
    const lent = match.map((r) => ({ program: r.program, ratio: r.debtRatio }))
    const places = match.slice(0, limit).map((r) => {
      const typical = Math.round(r.typical!)
      const local = placeOf(r.area, c.market.insuranceIndex)
      const { best } = evaluateHome(c.scenario, local, c.market.byTerm, typical)
      const at = best?.position
      if (best?.affordable && at!.loan) lent.push({ program: best.program, ratio: at!.backRatio })
      return {
        location: r.area.label, max_price_usd: r.price, typical_home_value_usd: typical, share_within_reach_percent: round(r.share * 100, 0),
        typical_home_monthly_usd: at ? Math.round(at.monthly.total) : null, property_tax_percent: round((annualTax(local, typical, c.scenario.floridaResident) / typical) * 100),
      }
    })
    const florida = areas.some((a) => a.residentTax)
    if (florida && purchase.florida_resident === undefined) c.assumptions.push({ field: 'florida_resident', value: false, source: 'Default' })
    if (florida && !purchase.florida_resident) {
      c.notes.push('Florida counties are worked out for someone who moves there after 2026. A buyer who lived in Florida by December 31, 2026 gets a larger homestead exemption and can reach higher prices there: send florida_resident true.')
    }
    c.notes.push(...match.slice(0, limit).filter((r) => r.area.taxOver).map((r) => leastTax(r.area)))
    c.notes.push(...new Set(lent.flatMap(({ program, ratio }) => ratioNotes(program ?? '', ratio))))
    if (lent.some(({ program }) => countsHousehold(program, c.scenario))) {
      c.notes.push(`${HOUSEHOLD} A smaller household can't get the USDA loan that some of these prices count on: send usda_rural_area false${c.scenario.program === 'usda' ? ' and another loan_program' : ''} for theirs.`)
    }
    /** No price works in any of them, so a smaller share would find none either. */
    const nowhere = areas.length > 0 && all.every((r) => r.price < 1)
    if (nowhere) {
      const largest = areas.reduce((a, b) => (homes(b.values) > homes(a.values) ? b : a))
      const local = placeOf(largest, c.market.insuranceIndex)
      const answer = evaluate(c.scenario, local, c.market.byTerm)
      const { title, detail, cautions, named } = explain(c.scenario, local, c.market.byTerm, answer)
      c.notes.push(...cautions, ...new Set(named.flatMap((o) => ratioNotes(o.program, o.position.backRatio))))
      c.notes.unshift(`In ${largest.label}: ${title}. ${detail}${c.scenario.program === 'best' && answer.offers.some((o) => o.program === 'cash' && o.price >= FIRST_HOME) ? ' To search for homes to buy without a loan, send loan_program "cash".' : ''}`)
    }
    if (minHomes > 0) c.notes.unshift(`Counties with fewer than ${minHomes.toLocaleString('en-US')} owner-occupied homes were left out.`)
    if (!nowhere && c.scenario.homeType === 'condo' && ['best', 'fha', 'va'].includes(c.scenario.program)) c.notes.push('FHA and VA loans only work for condos in approved buildings. Send loan_program "conventional" to see prices without them.')
    c.notes.push('Shares count existing homes by their owners\' own estimate of value, not homes for sale now.')
    const data = { counties_checked: areas.length, counties_that_match: match.length, places, ...footerOf(c) }
    const text = [
      `${match.length} of ${areas.length} counties have at least ${minShare}% of homes within reach.`,
      ...places.map((p, i) => `${i + 1}. ${p.location}: up to ${money(p.max_price_usd)}; ${p.share_within_reach_percent}% of homes are worth that or less. A typical home is ${money(p.typical_home_value_usd)}${p.typical_home_monthly_usd === null ? '' : `, about ${money(p.typical_home_monthly_usd)} a month`}. Property tax ${match[i].area.taxOver ? 'at least ' : ''}${p.property_tax_percent}%.`),
      match.length > places.length ? `${match.length - places.length} more match. Raise limit or narrow states to see them.` : '',
      match.length ? '' : !areas.length ? 'Lower min_owned_homes to search counties with fewer homes.' : nowhere ? 'No price works in any of them. The notes say why.' : 'Lower min_share_within_reach_percent to see the closest ones.',
      words.assumed(c.assumptions), ...c.notes.map((n) => `Note: ${n}`), `${WORKED_OUT} Not a loan offer.`,
    ]
    return { text, data }
  },
})
