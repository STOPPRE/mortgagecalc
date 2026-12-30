import { describe, expect, it } from 'vitest'
import countyData from '@/data/places/counties.json'
import rows from '@/data/closing-taxes.json'
import towns from '@/data/closing-taxes-towns.json'
import { areaNotes, closingOf, closingSource, evaluateHome, placeOf, RULES, type Area, type Place, type ProgramId, type Scenario } from '@/engine'
import { getArea, resolvePlace, searchPlaces } from '@/server/places'
import { closingCosts } from './helpers/lender'
import { buyer, RATES } from './helpers/people'

/** What buyers pay in taxes on a home and its mortgage. The expected amounts were worked out by hand from each law's own rates. */

const find = (text: string): Area => getArea(text) ?? resolvePlace(text).area ?? expect.fail(`"${text}" is not one place`)
const { settlement, counties, elsewhere }: Record<string, Record<string, number[]>> = RULES.closing as never
/** The same place without its taxes: title and recording fees only. */
const untaxed = (place: Place): Place => ({ ...place, closing: { settlement: place.closing.settlement, settlementRate: place.closing.settlementRate, transfer: [] } })
/** The taxes alone. They are counted twice, by the stand-in lender and by the engine. */
function taxes(text: string, price: number, loan = 0, who: Partial<Scenario> = {}): number {
  const place = placeOf(find(text))
  const s = buyer({ annualIncome: 2e5, monthlyDebts: 0, cash: 5e7, program: loan ? 'best' : 'cash', down: loan ? { kind: 'dollars', value: price - loan } : { kind: 'best' }, ...who })
  const bill = closingCosts(place, s, price, loan)
  const { closing } = evaluateHome(s, place, RATES, price).offers.find((o) => (loan ? Math.abs((o.position?.loan ?? 0) - loan) < 0.01 : o.program === 'cash'))!.position!.cash
  // A loan's own points are no tax, and these buyers pay none.
  expect(closing, `${text} ${price} ${loan}`).toBeCloseTo(bill, 2)
  return bill - closingCosts(untaxed(place), s, price, loan)
}
const notes = (text: string) => areaNotes(find(text)).filter((n) => n.topic === 'closing').map((n) => n.text)

describe('taxes on the deed and on the mortgage', () => {
  it.each([
    // [place, price, loan, tax]. The seller pays the deed tax in Florida, Minnesota and Oklahoma.
    ['Tampa, FL', 400_000, 320_000, 1_760], ['Tampa, FL', 400_000, 0, 0],
    ['Atlanta, GA', 400_000, 320_000, 400 + 960], ['Atlanta, GA', 400_000, 0, 400],
    ['Rochester, MN', 400_000, 320_000, 736], ['Minneapolis, MN', 400_000, 320_000, 768], ['Saint Paul, MN', 400_000, 320_000, 768],
    ['Nashville, TN', 400_000, 320_000, 1_480 + 368], ['Tulsa, OK', 400_000, 320_000, 320],
    // Alabama's deed tax leaves out what is borrowed, and its mortgage tax is higher: 80 + 480.
    ['Huntsville, AL', 400_000, 320_000, 560], ['Huntsville, AL', 400_000, 0, 400],
    ['Richmond, VA', 400_000, 320_000, 1_333.33 + 1_066.67], ['Wilmington, DE', 400_000, 0, 8_000],
    ['VT', 400_000, 0, 1_000 + 2_940], ['Manchester, NH', 400_000, 0, 3_000], ['Little Rock, AR', 400_000, 0, 660],
    ['Philadelphia, PA', 300_000, 0, 6_867], ['Pittsburgh, PA', 300_000, 0, 7_500], ['Bucks County, PA', 300_000, 0, 3_000],
    ['Chicago, IL', 300_000, 0, 2_250], ['Peoria, IL', 300_000, 0, 0],
    // Maryland, for someone who will live there. Montgomery County: half of $4,910 recordation, $6,000 county and $3,000 state.
    ['Montgomery County, MD', 600_000, 0, 6_955], ['Baltimore, MD', 300_000, 0, 4_390], ['Baltimore, MD', 1_200_000, 0, 12_000 + 5_890 + 4_500],
    // Maine: half of $2.20 for each $500, and of another $3.80 on the part above $1,000,000.
    ['Portland, ME', 400_000, 0, 880], ['Portland, ME', 2_000_000, 0, 4_400 + 3_800],
    ['Washington County, MD', 300_000, 0, 315 + 2_200], ['Garrett County, MD', 300_000, 0, 300 + 2_750], ['Howard County, MD', 300_000, 0, 3_375],
  ])('%s at $%i with a loan of $%i: $%d', (text, price, loan, tax) => expect(Math.abs(taxes(text, price, loan) - tax)).toBeLessThan(1))

  it('charges New York’s borrowers their part of the mortgage tax, by county, and by size in the city', () => {
    for (const [text, loan, tax] of [
      ['Nassau County, NY', 400_000, 3_200], ['Yonkers, NY', 400_000, 6_200], ['Ulster County, NY', 300_000, 1_500], ['Albany, NY', 300_000, 3_000],
      ['Brooklyn, NY', 499_900, 8_998.2], ['Brooklyn, NY', 500_000, 9_625], ['Staten Island, NY', 500_000, 9_625],
    ] as const) expect(taxes(text, loan * 1.25, loan) - taxes(text, loan * 1.25), text).toBeCloseTo(tax, 1)
    // From $1,000,000 on also on the price, and more of it in the city.
    expect(taxes('Albany, NY', 1_000_000)).toBeCloseTo(10_000, 1)
    expect(taxes('Albany, NY', 999_999)).toBeCloseTo(0, 1)
    expect(taxes('Manhattan, NY', 1_999_999)).toBeCloseTo(20_000, 1)
    expect(taxes('Manhattan, NY', 2_000_000)).toBeCloseTo(25_000, 1)
  })

  it('taxes a fee that is added to the loan like the rest of the mortgage, also for the line in New York City', () => {
    const closing = (program: ProgramId, price: number, loan: number) => {
      const s = buyer({ annualIncome: 5e5, monthlyDebts: 0, cash: 5e6, va: 'first', program, down: { kind: 'dollars', value: price - loan } })
      return evaluateHome(s, placeOf(find('Brooklyn, NY')), RATES, price).best!.position!.cash.closing
    }
    // $270,000 with 10% down: FHA adds 1.75% and the VA 1.25%, and 1.8% of that is tax. Besides, FHA lenders charge $220 and 0.01% of the
    // loan more than others, and VA lenders $790 and 0.02% less.
    const plain = closing('conventional', 300_000, 270_000)
    expect(closing('fha', 300_000, 270_000) - plain).toBeCloseTo(85.05 + 220 + 27, 2)
    expect(closing('va', 300_000, 270_000) - plain).toBeCloseTo(60.75 - 790 - 54, 2)
    // With FHA's fee $491,000 makes a mortgage of $499,592.50, and $491,500 one of $500,101.25, where the rate is 1.925%.
    // $500 more to borrow also takes 0.33% in title fees, and 0.06% or 0.07% for the lender.
    expect(closing('conventional', 600_000, 491_500) - closing('conventional', 600_000, 491_000)).toBeCloseTo(9 + 1.65 + 0.3, 2)
    expect(closing('fha', 600_000, 491_500) - closing('fha', 600_000, 491_000)).toBeCloseTo(634.28 + 1.65 + 0.35, 2)
  })

  it('starts a higher rate on the dollar the law names', () => {
    // Emeryville's table: $15 for each $1,000 up to $2,000,000, and $25 from $2,000,001. Buyers pay half.
    expect(taxes('Emeryville, CA', 2_000_001) - taxes('Emeryville, CA', 2_000_000)).toBeCloseTo(10_000, 1)
    expect(taxes('Emeryville, CA', 2_000_000) - taxes('Emeryville, CA', 1_999_999)).toBeCloseTo(0, 1)
  })

  it('charges Washington, DC’s first-time buyers half, up to an income and a price', () => {
    const first = { firstTimeBuyer: true, annualIncome: 150_000 }
    for (const [price, normal, mine] of [[399_999, 4_400, 2_900], [500_000, 7_250, 3_625], [794_000, 11_513, 5_756.5], [794_001, 11_513, 11_513]]) {
      expect(Math.abs(taxes('Washington, DC', price) - normal), `${price}`).toBeLessThan(0.1)
      expect(Math.abs(taxes('Washington, DC', price, 0, first) - mine), `${price}`).toBeLessThan(0.1)
    }
    expect(taxes('Washington, DC', 500_000, 0, { ...first, annualIncome: 209_340 })).toBeCloseTo(3_625, 1)
    expect(taxes('Washington, DC', 500_000, 0, { ...first, annualIncome: 209_341 })).toBeCloseTo(7_250, 1)
  })

  it('adds a town’s tax to its state’s', () => {
    const extra = (town: string, county: string, price: number) => taxes(town, price) - taxes(county, price)
    expect(extra('Aspen, CO', 'Pitkin County, CO', 1_000_000)).toBeCloseTo(5_000 + 9_000, 1)
    // Someone who will live in Avon can have $500,000 of the price left out.
    expect(extra('Avon, CO', 'Eagle County, CO', 900_000)).toBeCloseTo(8_000, 1)
    expect(extra('Avon, CO', 'Eagle County, CO', 450_000)).toBeCloseTo(0, 1)
    // The Peconic Bay tax is 2.5% above $400,000, and above $2,000,000 nothing is left out. New York's own 1% comes on top.
    expect(taxes('East Hampton Town, NY', 1_000_000)).toBeCloseTo(15_000 + 10_000, 1)
    expect(taxes('East Hampton Town, NY', 2_000_000)).toBeCloseTo(40_000 + 20_000, 1)
    expect(taxes('East Hampton Town, NY', 2_000_001)).toBeCloseTo(50_000 + 20_000, 1)
    // The Vineyard's land bank covers its county but for one island town.
    expect(extra('Edgartown, MA', 'Gosnold, MA', 1_000_000)).toBeCloseTo(20_000, 1)
  })
})

describe('the files these taxes come from', () => {
  it('adds what recording the papers costs to the title fees', () => {
    const fixed = (text: string) => closingOf(find(text)).settlement
    // Washington, Philadelphia and Long Island charge more than most to record a deed, and some states charge less.
    for (const [text, state, more] of [['Austin, TX', 'TX', 0], ['Seattle, WA', 'WA', 460], ['Philadelphia, PA', 'PA', 360], ['Pittsburgh, PA', 'PA', 230], ['Cleveland, OH', 'OH', 0],
      ['Hartford, CT', 'CT', 180], ['Wichita, KS', 'KS', 230], ['Baton Rouge, LA', 'LA', 210], ['Boston, MA', 'MA', 190], ['Billings, MT', 'MT', 80], ['Newark, NJ', 'NJ', 120], ['Portland, OR', 'OR', 110],
      ['Wilmington, DE', 'DE', 150], ['Burlington, VT', 'VT', 190], ['Phoenix, AZ', 'AZ', -110], ['Atlanta, GA', 'GA', -120], ['Detroit, MI', 'MI', -110], ['Albuquerque, NM', 'NM', -120],
      ['Charleston, SC', 'SC', -130], ['Sioux Falls, SD', 'SD', -110], ['Milwaukee, WI', 'WI', -110],
      ['Denver, CO', 'CO', -80], ['Honolulu, HI', 'HI', -90], ['Boise, ID', 'ID', -110], ['Indianapolis, IN', 'IN', -60], ['Portland, ME', 'ME', -100], ['Minneapolis, MN', 'MN', -80], ['Jackson, MS', 'MS', -100],
      ['Charlotte, NC', 'NC', -80], ['Fargo, ND', 'ND', -80], ['Las Vegas, NV', 'NV', -90], ['Tulsa, OK', 'OK', -90], ['Salt Lake City, UT', 'UT', -80], ['Charleston, WV', 'WV', -100], ['Cheyenne, WY', 'WY', -80]] as const) {
      expect(fixed(text), text).toBe(settlement[state][0] + rows.recordingFee + more)
    }
    // Counties far from the rest of their state have title fees of their own, and then the rest of it has too. A whole state has the average of all of it.
    for (const [text, fees, more] of [['Los Angeles, CA', counties['06037'], 0], ['Fresno, CA', elsewhere.CA, 0], ['Miami, FL', counties['12086'], 0], ['Tampa, FL', elsewhere.FL, 0], ['Chicago, IL', counties['17031'], 0],
      ['Kendall County, IL', counties['17093'], 0], ['Peoria, IL', elsewhere.IL, 0], ['Brooklyn, NY', counties['36047'], 160], ['Albany, NY', elsewhere.NY, 160],
      ['Nassau County, NY', counties['36059'], 1_140], ['Suffolk County, NY', counties['36103'], 600], ['California', settlement.CA, 0], ['Florida', settlement.FL, 0]] as const) {
      expect([fixed(text), closingOf(find(text)).settlementRate], text).toEqual([fees[0] + rows.recordingFee + more, fees[1] / 100])
    }
    expect(settlement.CA).not.toEqual(elsewhere.CA)
    // Typed in by hand, so that nothing moves them unnoticed.
    expect([settlement.US, settlement.CA, settlement.CO, settlement.OH, elsewhere.FL, elsewhere.IL, counties['06037'], counties['17031'], counties['17093']])
      .toEqual([[1_970, 0.32], [2_730, 0.29], [1_870, 0.05], [2_100, 0.2], [2_010, 0.51], [1_590, 0.11], [3_430, 0.29], [4_260, 0.12], [4_600, 0]])
    expect(rows.recordingFee).toBeGreaterThan(100)
    // Without a place, it is the average of the whole country.
    expect(closingOf({ state: null, fips: null }).settlement).toBe(settlement.US[0] + rows.recordingFee)
    // And of its taxes: 0.119% of the price and 0.121% of the loan. Title companies take 0.32% of the loan.
    const { transfer: [{ rate }], loan, settlementRate } = closingOf({ state: null, fips: null })
    expect(rate * 400_000 + loan! * 380_000).toBeCloseTo(476 + 459.8, 6)
    expect(settlementRate).toBeCloseTo(0.0032, 9)
  })

  it('tells a buyer in New Hampshire about its tax', () => {
    expect(notes('Manchester, NH')).toEqual(['Closing costs include half of the transfer tax here, 0.75% of the price. The seller usually pays the other half.'])
  })

  it('names only counties and towns that exist, and every town leads to its tax', () => {
    const known = new Set(countyData.counties.map((c) => c[0] as string))
    for (const fips of Object.keys(rows.counties)) expect(known.has(fips), fips).toBe(true)
    const reached = new Set<string>()
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') for (const m of searchPlaces(letter, 1e6)) {
      const tax = getArea(m.id)!.closingTax
      if (tax) reached.add((tax as unknown as { id: string }).id ?? tax.name!)
    }
    for (const t of towns.towns) {
      expect(t.counties.every((c) => known.has(c)), t.name).toBe(true)
      expect(reached.has(t.name), t.name).toBe(true)
    }
    expect(towns.towns.length).toBeGreaterThan(110)
  })
  it('has a row and a source for every state, and for every place it speaks of', () => {
    expect(new Set([...Object.keys(rows.states), 'PR'])).toEqual(new Set(countyData.counties.map((c) => c[2] as string)))
    // Puerto Rico gets the country's average, and says so.
    const [island, country] = [find('San Juan, PR'), { state: null, fips: null }]
    expect(closingOf(island)).toEqual(closingOf(country))
    expect(closingSource(island)).toBe('Average fees and taxes in the US, and prepaid tax and insurance')
    expect(closingSource(find('Austin, TX'))).toBe('Average title fees in TX, average US lender fees, typical recording fees, and prepaid tax and insurance')
    expect(closingSource(find('Tampa, FL'))).toBe('Average title fees in this part of FL, average US lender fees, typical recording fees, the taxes buyers pay in Tampa, FL, and prepaid tax and insurance')
    expect(closingSource(find('Miami, FL'))).toBe('Average title fees in this county, average US lender fees, typical recording fees, the taxes buyers pay in Miami, FL, and prepaid tax and insurance')
    // Someone who pays cash has no lender, no tax on a mortgage and no property tax to pay ahead. New York taxes the price only from $1,000,000 on.
    for (const [text, said] of [
      ['San Juan, PR', 'Average fees and taxes in the US, and a year of insurance'], ['Austin, TX', 'Average title fees in TX, typical recording fees, and a year of insurance'],
      ['Tampa, FL', 'Average title fees in this part of FL, typical recording fees, and a year of insurance'], ['Philadelphia, PA', 'Average title fees in PA, typical recording fees, the taxes buyers pay in Philadelphia, PA, and a year of insurance'],
      ['Buffalo, NY', 'Average title fees in this part of NY, typical recording fees, any taxes buyers pay in Buffalo, NY, and a year of insurance'],
      // Kingston has a tax of its own, on the part of the price above $437,000.
      ['Kingston, NY', 'Average title fees in this part of NY, typical recording fees, any taxes buyers pay in Kingston, NY, and a year of insurance'],
    ]) expect(closingSource(find(text), false)).toBe(said)
    // Santa Fe's starts above $1,029,000, and New Mexico has none on mortgages.
    expect(closingSource(find('Santa Fe, NM'))).toBe('Average title fees in NM, average US lender fees, typical recording fees, any taxes buyers pay in Santa Fe, NM, and prepaid tax and insurance')
    const state = new Map(countyData.counties.map((c) => [c[0] as string, c[2] as string]))
    const sources = rows.sources as Record<string, string>
    for (const st of [...Object.keys(rows.states), ...Object.keys(rows.counties).map((c) => state.get(c)!)]) expect(sources[st], st).toMatch(/^https:\/\//)
    for (const t of towns.towns as { name: string; counties: string[]; source?: string }[]) expect(t.source ?? sources[state.get(t.counties[0])!], t.name).toMatch(/^https?:\/\//)
  })
  it('never makes a cheaper home cost more in tax, except at a line someone is told about', () => {
    for (const text of ['Montgomery County, MD', 'Baltimore, MD', 'Garrett County, MD', 'Harford County, MD', 'VT', 'Aspen, CO', 'Pittsburgh, PA']) {
      let last = 0
      for (let price = 50_000; price <= 1_500_000; price += 50_000) {
        const now = taxes(text, price)
        expect(now, `${text} ${price}`).toBeGreaterThan(last)
        last = now
      }
    }
  })
})

describe('a ZIP code in a town that taxes buyers', () => {
  it('pays that town’s tax where nearly all of it is there, and is told otherwise', () => {
    for (const [zip, town] of [['60614', 'Chicago'], ['60426', 'Harvey'], ['15213', 'Pittsburgh'], ['81611', 'Aspen']]) expect(find(zip).closingTax?.name, zip).toBe(town)
    expect(taxes('60614', 300_000)).toBeCloseTo(2_250, 1)
    // Philadelphia is a county of its own.
    expect(taxes('19103', 300_000)).toBeCloseTo(6_867, 1)
    // Scarsdale's ZIP code reaches into Yonkers, where the mortgage tax is higher.
    expect(find('10583').closingTax).toBeUndefined()
    expect(notes('10583').join(' ')).toContain('Yonkers taxes buyers at its own rate, which is not counted here. Choose the town if the home is there.')
    expect(find('78704').closingTax).toBeUndefined()
    expect(notes('78704')).toEqual([])
  })
})

describe('what a buyer is told about them', () => {
  it.each([
    ['Washington, DC', ['Closing costs include the recordation tax here, 1.1% of the price, or 1.45% from $400,000, which buyers pay. First-time buyers with a yearly income up to $209,340 pay 0.725% on homes up to $794,000. That limit is for one person, which is what this counts. For two people it is $239,220, for three $269,100 and for four $298,980.']],
    ['Montgomery County, MD', ['Closing costs include half of the transfer and recordation taxes here, 0.75% of the price, and more on the part above $100,000. The seller usually pays the other half. That is the rate for people who will live in the home. First-time buyers can owe much less.']],
    ['Baltimore, MD', ['Closing costs include half of the transfer and recordation taxes here, 1% of the price, and 0.5% more on the part above $22,000, plus 0.375% of all of it for homes above $1,000,000. The seller usually pays the other half. That is the rate for people who will live in the home. First-time buyers can owe much less.']],
    ['Washington County, MD', ['Closing costs include half of the transfer and recordation taxes here, 0.63% of the price, and 0.25% more on the part above $50,000. The seller usually pays the other half. First-time buyers can owe much less.']],
    ['Avon, CO', ['Closing costs include the transfer tax in Avon, 2% of the price above $500,000, which buyers pay. That is the rate for people who will live in the home. It takes an application and a year of living there.']],
    ['Pittsburgh, PA', ['Closing costs include half of the transfer tax in Pittsburgh, 2.5% of the price. The seller usually pays the other half.']],
    // Every step, not only the lowest and the highest: most homes there cost something in between.
    ['Oakland, CA', ['Closing costs include half of the transfer tax in Oakland, 0.5% of the price, or 0.75% above $300,000, 0.875% above $2,000,000 and 1.25% above $5,000,000. The seller usually pays the other half.']],
    ['Vail, CO', ['Closing costs include the transfer tax in Vail, 1% of the price. The contract decides who pays it, and this counts it for the buyer.']],
    ['Brooklyn, NY', ['With a mortgage, closing costs include New York’s tax on it, 1.8% of the loan and any fee added to it, or 1.925% from $500,000. Someone who pays cash or buys a co-op does not owe it. Homes of $1,000,000 or more bring another tax, starting at 1% of the price.']],
    ['Buffalo, NY', ['With a mortgage, closing costs include New York’s tax on it, 0.75% of the loan and any fee added to it. Someone who pays cash or buys a co-op does not owe it.']],
    ['Austin, TX', []], ['Tampa, FL', []], ['Phoenix, AZ', []],
  ] as [string, string[]][])('%s', (text, said) => expect(notes(text)).toEqual(said))
  it('names the towns in a county that have their own', () => {
    const [cook] = notes('Cook County, IL')
    expect(cook).toMatch(/^Chicago, Mount Prospect, Calumet City and \d+ other towns tax buyers at their own rates, which are not counted here\. Choose the town if the home is in one of them\.$/)
    expect(notes('Pitkin County, CO')).toEqual(['Aspen and Snowmass Village tax buyers at their own rates, which are not counted here. Choose the town if the home is in one of them.'])
  })
})
