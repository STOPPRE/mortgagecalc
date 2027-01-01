import { describe, expect, it } from 'vitest'
import countyData from '@/data/places/counties.json'
import nightMap from '@/data/places/night-map.json'
import zipRows from '@/data/places/zips.json'
import { areaNotes, placeOf, typicalValue, type Area } from '@/engine'
import { annualTax } from '@/engine/place'
import local from '@/scripts/data/local-tax.json'
import { countyAreas, getArea, resolvePlace, searchPlaces } from '@/server/places'

/** Whose tax and whose home value a place gets. The expected figures were copied by hand from the tables they come from. */

const find = (text: string): Area => getArea(text) ?? resolvePlace(text).area ?? expect.fail(`"${text}" is not one place`)
const taxAt = (area: Area, price: number, resident = false) => annualTax(placeOf(area), price, resident)
/** A new buyer's yearly tax as a percent of a price. */
const percentAt = (area: Area, price: number) => (100 * taxAt(area, price)) / price
const notes = (area: Area, resident = false) => areaNotes(area, resident).map((n) => n.text).join(' ')
/** Every place the search can offer. Each name starts with a letter. */
const everyPlace = () => [...'abcdefghijklmnopqrstuvwxyz'].flatMap((c) => searchPlaces(c, 1e6)).map((m) => m.id)

describe('Maryland and Michigan, where every town adds its own tax', () => {
  it.each([
    // Maryland: 94% x (the total in the state's table + 0.112).
    ['Salisbury, MD', 1.838], ['Hagerstown, MD', 1.854], ['Cumberland, MD', 1.857], ['Frederick, MD', 1.716], ['Annapolis, MD', 1.347], ['Bowie, MD', 1.606],
    // Michigan: half the mills on a principal residence.
    ['Detroit, MI', 3.209], ['Eastpointe, MI', 3.019], ['Oak Park, MI', 3.004], ['Ann Arbor, MI', 2.633], ['Highland Park, MI', 3.161],
    ['Canton, MI', 2.096], ['Clinton Township, MI', 2.319], ['Redford, MI', 2.974],
  ])('%s pays %s percent', (text, percent) => {
    const area = find(text)
    expect(percentAt(area, 250_000)).toBeCloseTo(percent, 2)
    expect(area.taxFrom).toBeUndefined()
  })

  it('carries the total of every town in the two state tables', () => {
    const rate = { MD: (total: number) => 0.94 * (total + 0.112), MI: (mills: number) => mills / 20 }
    const found = new Map<string, number[]>()
    for (const id of everyPlace()) {
      const area = getArea(id)!
      if (area.state !== 'MD' && area.state !== 'MI') continue
      // "Alpena Township" is Alpena, but Bay City is not Bay.
      const name = area.label.split(',')[0]
      for (const n of new Set([name, name.replace(/ (City|Town|Township|Village)$/, '')])) found.set(`${area.state} ${n}`, [...(found.get(`${area.state} ${n}`) ?? []), area.tax[0][0]])
    }
    for (const state of ['MD', 'MI'] as const) {
      const towns = Object.values(local.states[state].values) as [string, number, number?, number?][]
      expect(towns.length).toBeGreaterThan(state === 'MD' ? 150 : 1_700)
      const missing = towns.filter(([name, total]) => !found.get(`${state} ${name}`)?.some((r) => Math.abs(r - rate[state](total)) < 0.0002)).map(([name]) => name)
      expect(missing, state).toEqual([])
    }
  })

  it('gives a ZIP code the city\'s tax where nearly all of it is in the city, and says whose it is', () => {
    for (const [zip, town, percent] of [
      ['48201', 'Detroit', 3.209], ['48205', 'Detroit', 3.209], ['48224', 'Detroit', 3.209], ['48021', 'Eastpointe', 3.019], ['48187', 'Canton Township', 2.096],
      ['20715', 'Bowie', 1.606], ['20770', 'Greenbelt', 1.904],
    ] as const) {
      const area = find(zip)
      expect(area.taxFrom, zip).toBe(town)
      expect(percentAt(area, 250_000), zip).toBeCloseTo(percent, 2)
      expect(notes(area), zip).toContain(`This is the tax rate in ${town}, where nearly all of ${zip} is.`)
    }
    // Hamtramck lies inside Detroit's ZIP codes, Frederick's 21702 is half countryside, and the village of Almont adds its own tax inside its township.
    for (const zip of ['48212', '21702', '48003']) expect(find(zip).taxFrom, zip).toBe(find(zip).county)
  })

  it('says how much is missing where only the county\'s rate is known', () => {
    // 21801 is about half Salisbury and half open country, and 48505 is split between Flint and the townships around it.
    for (const text of ['21801', '21740', '48505', 'Wicomico County, MD', 'Wayne County, MI', 'MD', 'MI']) expect(notes(find(text)), text).toMatch(/up to about twice this, so enter the home’s own tax/)
    // Nothing is missing here: these are towns, or places outside every town, or counties that have no towns.
    for (const text of ['Salisbury, MD', 'Detroit, MI', '48201', 'Canton, MI', 'Bethesda, MD', 'Baltimore, MD', '21201', 'Baltimore County, MD', 'Howard County, MD', 'Columbia, MD']) expect(notes(find(text)), text).not.toMatch(/twice/)
  })

  it('kept the state tables intact', () => {
    for (const [state, { values, checksum }] of Object.entries(local.states)) {
      const rows = Object.values(values) as [string, number, number?, number?][]
      expect(rows.length, state).toBe(checksum.count)
      expect(rows.reduce((sum, r) => sum + r[1], 0), state).toBeCloseTo(checksum.sum, 3)
      for (const [name, rate, low = rate, high = rate] of rows) expect(low <= rate && rate <= high && low > 0.8 && high < 100, name).toBe(true)
    }
  })
})

describe('North Dakota\'s $1,600 credit', () => {
  const counties = () => countyAreas(['ND'])
  /** The dollars taken off the bill of a home far above any exemption. */
  const credit = (area: Area) => (area.tax[0][0] / 100) * 1_000_000 - taxAt(area, 1_000_000)

  it('comes off the bill everywhere in the state, whatever the local rate', () => {
    expect(counties()).toHaveLength(53)
    const areas = [...counties(), find('ND'), ...['Fargo, ND', 'Bismarck, ND', 'Minot, ND', 'Williston, ND', '58102', '58103', '58504', '58701'].map(find)]
    for (const area of areas) if (area.tax[0][0] > 0) expect(credit(area), area.label).toBeCloseTo(1_600, 0)
    for (const zip of Object.keys(zipRows).filter((z) => z.startsWith('58'))) {
      const area = getArea(zip)!
      if (area.state === 'ND' && area.tax[0][0] > 0) expect(credit(area), zip).toBeCloseTo(1_600, 0)
    }
    expect(taxAt(find('SD'), 300_000)).toBeCloseTo((300_000 * find('SD').tax[0][0]) / 100, 6)
  })
  it('never turns a small bill into money back', () => {
    for (const area of counties()) expect(taxAt(area, 60_000), area.label).toBeGreaterThanOrEqual(0)
  })
  it('reaches the night map', () => {
    const rows = nightMap.counties as unknown as [string, string, string, [number, number][]][]
    const mine = rows.filter((c) => c[2] === 'ND')
    expect(mine.length).toBeGreaterThan(5)
    for (const [fips, name, , tax] of mine) {
      expect(tax, name).toEqual(getArea(`fips-${fips}`)!.tax)
      expect(tax[0][1], name).toBeGreaterThan(80_000)
    }
  })
  it('is in the note, which no longer says the figure may read low', () => {
    for (const text of ['Fargo, ND', 'Cass County, ND', 'ND', '58102']) {
      expect(notes(find(text)), text).toContain('Includes the $1,600 primary residence credit, which you apply for every year by April 1.')
      expect(notes(find(text)), text).not.toMatch(/read low/)
    }
    expect(notes(find('Montgomery County, AL'))).toMatch(/read low/)
  })
})

describe('Florida, for someone who already lives there', () => {
  // School rate x (price - $25,000) + the other rates x (price - $250,000), from the state's 2026 millage.
  it.each([
    ['Hillsborough County, FL', 400_000, 6_742, 4_247], ['Broward County, FL', 450_000, 7_995, 5_369], ['Orange County, FL', 400_000, 5_686, 3_796],
    ['Duval County, FL', 320_000, 4_839, 2_621], ['Miami-Dade County, FL', 600_000, 10_281, 7_927], ['Marion County, FL', 250_000, 3_381, 1_416],
  ])('%s at $%i: $%i for a newcomer, $%i for a resident', (text, price, newcomer, resident) => {
    expect(Math.round(taxAt(find(text), price))).toBe(newcomer)
    expect(Math.round(taxAt(find(text), price, true))).toBe(resident)
  })
  it('gives a city and a ZIP code the same two answers as their county', () => {
    for (const text of ['Tampa, FL', '33602']) expect(find(text).residentTax, text).toEqual(find('Hillsborough County, FL').residentTax)
  })
})

describe('a city\'s own figures', () => {
  it.each([
    ['Flint, MI', 53_500], ['Detroit, MI', 83_900], ['Camden, NJ', 112_000], ['Cleveland, OH', 102_000], ['Santa Monica, CA', 1_755_500], ['Compton, CA', 580_200],
    ['Highland Park, TX', 1_989_900], ['Cambridge, MA', 1_092_100], ['Buffalo, NY', 164_200], ['Edison, NJ', 496_900], ['Amherst, NY', 311_600],
  ])('%s: the middle home was worth $%i in the survey', (text, value) => {
    const area = find(text)
    expect(area.medianValue).toBe(value)
    expect(area.valueFrom).toBeUndefined()
    expect(area.valueOver).toBeUndefined()
  })
  it.each([
    // Median tax over median value.
    ['Buffalo, NY', 1_622, 164_200], ['Cambridge, MA', 4_802, 1_092_100], ['Austin, TX', 8_024, 555_300], ['Chicago, IL', 4_943, 334_100], ['Upper Darby, PA', 5_254, 219_100], ['14220', 1_867, 186_200],
  ])('%s: $%i a year on a $%i home', (text, tax, value) => {
    const area = find(text)
    expect(taxAt(area, value)).toBeCloseTo(tax, 0)
    expect(area.taxFrom).toBeUndefined()
  })
  it('says the middle home costs more than $2,000,000 where that is all the survey knows', () => {
    for (const text of ['90210', '85253', 'Beverly Hills, CA']) {
      expect(find(text), text).toMatchObject({ medianValue: 2_000_000, valueOver: true })
      expect(find(text).valueFrom, text).toBeUndefined()
      expect(typicalValue(find(text)), text).toBe(2_000_000)
    }
  })
  it.each([
    // The survey stops counting at $10,000 a year and at $2,000,000, so the rate of these towns comes from all taxes over all home values.
    // New Jersey's own effective rates for 2025.
    ['Paterson, NJ', 2.421], ['Edison, NJ', 2.005], ['Hoboken, NJ', 1.07], ['Princeton, NJ', 1.814], ['Summit, NJ', 1.475], ['Westfield, NJ', 1.81], ['Ridgewood, NJ', 1.944], ['Montclair, NJ', 2.16],
    // Connecticut's mill rates for fiscal 2027, on 70% of a home's value, in two towns that have just been revalued.
    ['Greenwich, CT', 0.709], ['Westport, CT', 0.924],
  ])('%s: within 7 percent of the rate its state publishes, %s', (text, published) => {
    const area = find(text)
    expect(Math.abs(percentAt(area, 900_000) / published - 1)).toBeLessThan(0.07)
    expect([area.taxFrom, area.taxOver]).toEqual([undefined, undefined])
  })
  it('never shows a rate that is too low for the bills people there really pay', () => {
    // The typical bill is over $10,000 on a $470,100 home, and too few homes were surveyed to know the rate any better. The county's is far lower.
    const wyncote = find('Wyncote, PA')
    expect(taxAt(wyncote, 470_100)).toBeGreaterThanOrEqual(9_999)
    expect(percentAt(wyncote, 470_100)).toBeGreaterThan(percentAt(find('Montgomery County, PA'), 470_100) * 1.3)
    expect(wyncote).toMatchObject({ taxOver: true, medianValue: 470_100 })
    expect(notes(wyncote)).toMatch(/over \$10,000 a year/)
    // Many owners in Scarsdale's county live in co-ops and get no bill, so it keeps the rate worked out for the county.
    expect(find('Scarsdale, NY')).toMatchObject({ taxFrom: 'Westchester County', tax: find('Westchester County, NY').tax })
    expect(notes(find('Scarsdale, NY'))).toMatch(/Westchester County/)
  })
  it('calls Manhattan\'s rate a minimum, wherever that rate is shown', () => {
    const county = find('New York County, NY')
    // Typed in by hand: a bill of $10,001 on the middle home. With any other rate there, it may not be a minimum any more.
    expect(county.tax).toEqual([[Number(((100 * 10_001) / county.medianValue!).toFixed(2)), 0]])
    for (const text of ['New York County, NY', 'Manhattan, NY']) {
      expect(find(text), text).toMatchObject({ tax: county.tax, taxOver: true })
      expect(notes(find(text)), text).toContain(`In the Census survey, the typical property tax bill in ${text}, was over $10,000 a year. That is as far as the survey counts, so the typical rate is at least 0.92%.`)
    }
    const zips = Object.entries(zipRows as unknown as Record<string, unknown[]>).filter(([, row]) => row[0] === county.fips).map(([zip]) => find(zip))
    const [borrowed, own] = [zips.filter((a) => a.taxFrom), zips.filter((a) => !a.taxFrom)]
    expect([borrowed.length, own.length]).toEqual([55, 14])
    for (const area of borrowed) {
      expect(area, area.id).toMatchObject({ tax: county.tax, taxOver: true })
      // It was once called the average there.
      expect(notes(area), area.id).toContain(`In the Census survey, the typical property tax bill in New York County was over $10,000 a year. That is as far as the survey counts, so the typical rate is at least 0.92%. The rate in ${area.id} may differ.`)
      expect(notes(area), area.id).not.toMatch(/average tax rate/)
    }
    // The others have a rate of their own. In seven of them the typical bill is under $10,000, so nothing is missing from it.
    for (const area of own) expect(/at least/.test(notes(area)), area.id).toBe(area.taxOver === true)
    expect(own.filter((a) => a.taxOver).map((a) => a.id)).toEqual(['10009', '10010', '10016', '10017', '10018', '10036', '10075'])
    // Suffolk County's rate comes from bills past $10,000.
    expect(countyAreas().filter((a) => a.taxOver).map((a) => a.label)).toEqual(['New York County, NY'])
  })
  it('borrows from the county, and names it, where too few homes were surveyed', () => {
    const county = getArea('loving-county-tx')!
    const mentone = find('Mentone, TX')
    expect(mentone).toMatchObject({ county: 'Loving County', valueFrom: 'Loving County', taxFrom: 'Loving County', medianValue: county.medianValue, tax: county.tax })
  })
  it('a city that is a whole county has that county\'s figures, and they are its own', () => {
    for (const [city, county] of [['San Francisco, CA', 'San Francisco County, CA'], ['Philadelphia, PA', 'Philadelphia County, PA'], ['Baltimore, MD', 'fips-24510'], ['Brooklyn, NY', 'Kings County, NY'], ['Denver, CO', 'Denver County, CO'], ['Washington, DC', 'fips-11001']]) {
      const [a, b] = [find(city), find(county)]
      expect({ ...a, id: '', label: '', county: null }, city).toEqual({ ...b, id: '', label: '', county: null })
      expect(a.county, city).toBe(b.label.replace(/, ..$/, ''))
    }
  })
  it('is never silent about a borrowed figure', () => {
    const counties = new Map(countyAreas().map((c) => [c.fips, c]))
    const silent: string[] = []
    for (const id of [...everyPlace(), ...Object.keys(zipRows)]) {
      const area = getArea(id)!
      if (!area.county) continue
      const home = counties.get(area.fips)!
      const borrowed = [area.valueFrom, area.taxFrom].filter(Boolean)
      if (borrowed.some((name) => name !== area.county && !/^(MD|MI)$/.test(area.state!))) silent.push(id)
      if (area.valueFrom && area.medianValue !== home.medianValue) silent.push(id)
      if (area.taxFrom && !notes(area).includes(area.taxFrom)) silent.push(id)
    }
    expect(silent).toEqual([])
  })
})

describe('what current owners pay, next to what a buyer pays', () => {
  it('says "a new buyer pays more" exactly where that is so', () => {
    const reset = [...countyAreas(['CA', 'FL', 'MI', 'OK', 'NM', 'AR', 'MD']), ...Object.keys(zipRows).map((z) => getArea(z)!).filter((a) => a.taxBasis === 'reset'), ...['CA', 'FL', 'MI', 'OK', 'NM', 'AR', 'MD'].map(find)]
    expect(reset.length).toBeGreaterThan(5_000)
    const wrong = reset.filter((a) => {
      const buyers = percentAt(a, typicalValue(a) ?? a.premiumValue * a.valueIndex)
      return Math.abs(buyers - a.ownerTaxPercent) > 0.01 && /but a new buyer pays more/.test(notes(a)) !== a.ownerTaxPercent < buyers
    })
    expect(wrong.map((a) => a.label)).toEqual([])
    // The sentence itself stays where it is true, and the owner's rate stays where it is not.
    expect(notes(find('Los Angeles County, CA'))).toMatch(/pays 0\.\d\d% of value, but a new buyer pays more\./)
    expect(notes(find('Ashley County, AR'))).toMatch(/pays 0\.60% of value\./)
  })
  it('counts every town and county once', () => expect(countyData.counties).toHaveLength(3_221))
})
