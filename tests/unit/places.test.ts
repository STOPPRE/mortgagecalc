import { describe, expect, it } from 'vitest'
import cityRows from '@/data/places/cities.json'
import countyData from '@/data/places/counties.json'
import nightMap from '@/data/places/night-map.json'
import zipRows from '@/data/places/zips.json'
import { shareWithin, valueAtShare } from '@/engine/homes'
import { areaNotes, placeOf } from '@/engine/locations'
import { annualInsurance, annualTax } from '@/engine/place'
import { RULES } from '@/engine/rules'
import { evaluate } from '@/engine/scenario'
import { typicalValue } from '@/engine/where'
import official from '@/scripts/data/official-tax.json'
import { getArea, resolvePlace, searchPlaces, STATES } from '@/server/places'
import { buyer, RATES } from './helpers/people'

const counties = countyData.counties as unknown as (string | number | null | number[] | number[][])[][]
/** How the survey says that the typical bill is over $10,000 a year. */
const OVER_10_000 = 10_001
const place = (id: string) => placeOf(getArea(id)!)
const taxPercent = (id: string, price: number) => (100 * annualTax(place(id), price)) / price

describe('location data', () => {
  it('covers every county with homes, and every column is sane', () => {
    expect(counties).toHaveLength(3_221)
    for (const c of counties) {
      const [id, name, state, median, index, owner, , tax, premium, premiumValue, conforming, fha, dues, values] = c as unknown as [string, string, string, number | null, number, number, string, number[][], number, number, number, number, number | null, number[]]
      const where = `${id} ${name}`
      expect(id, where).toMatch(/^\d{5}$/)
      expect(state, where).toMatch(/^[A-Z]{2}$/)
      expect(median === null || (median >= 9_999 && median <= 2_000_001), where).toBe(true)
      expect(index > 0.75 && index < 1.6, `${where} index ${index}`).toBe(true)
      expect(owner >= 0 && owner < 4, `${where} owner ${owner}`).toBe(true)
      // North Dakota's credit is $1,600 whatever the rate, so it covers more of the price where the rate is low.
      for (const [rate, exempt] of tax) expect(rate >= 0 && rate < 5 && exempt >= 0 && exempt < (state === 'ND' ? 160_100 / rate : 120_000), `${where} ${tax}`).toBe(true)
      expect(premium > 400 && premium < 9_000 && premiumValue > 30_000, where).toBe(true)
      expect(conforming >= 855_400 && conforming <= 1_283_100 * 1.5, where).toBe(true)
      expect(fha >= 556_010, where).toBe(true)
      expect(dues === null || (dues > 0 && dues < 3_000), where).toBe(true)
      expect(values, where).toHaveLength(26)
    }
  })

  it('has a published median that sits inside the published brackets', () => {
    let checked = 0
    for (const c of counties) {
      const [median, values] = [c[3] as number | null, c[13] as number[]]
      if (!median || median > 1_900_000 || values.reduce((a, b) => a + b, 0) < 2_000) continue
      checked++
      // Half the homes should sit under the median, give or take the width of one bracket.
      const share = shareWithin(values, median)
      expect(share > 0.4 && share < 0.6, `${c[0]}: ${share.toFixed(3)} under $${median}`).toBe(true)
    }
    expect(checked).toBeGreaterThan(2_500)
  })

  it('points every ZIP code and city at a real county', () => {
    const known = new Set(counties.map((c) => c[0]))
    const zips = Object.entries(zipRows as unknown as Record<string, [string, number, number | null, number | null, string[]?]>)
    expect(zips.length).toBeGreaterThan(33_000)
    for (const [zip, [county, share, rate, , others = []]] of zips) {
      if (!known.has(county) || others.some((o) => !known.has(o)) || share < 1 || share > 100 || (rate !== null && rate !== OVER_10_000 && !(rate >= 0 && rate < 8))) throw new Error(`Bad row for ${zip}`)
    }
    for (const [name, county, homes, kind, value = null, rate = null] of cityRows as unknown as [string, string, number, number, number?, number?][]) {
      if (!name || !known.has(county) || !(homes > 0) || !(kind >= 0 && kind <= 6) || (value !== null && !(value > 9_999 && value <= 2_000_001)) || (rate !== null && rate !== OVER_10_000 && !(rate >= 0 && rate < 8))) throw new Error(`Bad row for ${name}`)
    }
  })

  it('kept the official tax tables intact', () => {
    for (const [state, t] of Object.entries(official.newBuyer)) {
      const rows = Object.values(t.values as Record<string, number | number[]>)
      expect(rows.length, state).toBe(t.checksum.count)
      const sums = [t.checksum.sum].flat() as number[]
      sums.forEach((sum, i) => expect(rows.reduce<number>((a, r) => a + [r].flat()[i], 0), state).toBeCloseTo(sum, 3))
    }
  })
})

describe('local estimates against published figures', () => {
  it.each([
    // A new buyer's rate at the county's median value, from the state's own millage.
    ['miami-dade-county-fl', 463_000, 1.676], ['broward-county-fl', 402_600, 1.761],
    ['palm-beach-county-fl', 443_700, 1.575], ['duval-county-fl', 288_800, 1.5],
    ['los-angeles-county-ca', 834_200, 1.181 * (1 - 7_000 / 834_200)],
    ['travis-county-tx', 523_000, 1.4774],
  ])('%s property tax', (id, value, expected) => expect(taxPercent(id, value)).toBeCloseTo(expected, 1))

  it.each([
    ['travis-county-tx', 2_477], ['miami-dade-county-fl', 4_061], ['los-angeles-county-ca', 1_990], ['cook-county-il', 2_065],
    ['essex-county-nj', 2_036], ['tulsa-county-ok', 3_034], ['orleans-parish-la', 4_881], ['tx', 3_172], ['us', 2_168],
  ])('%s home insurance at $400,000', (id, expected) => expect(annualInsurance(place(id), 400_000)).toBeCloseTo(expected, -0.4))

  it('uses each county\'s own loan limits', () => {
    expect(place('los-angeles-county-ca').limits).toEqual({ baseline: 855_400, conforming: 1_283_100, fha: 1_283_100 })
    expect(place('cook-county-il').limits).toEqual({ baseline: 855_400, conforming: 855_400, fha: 556_010 })
    expect(place('honolulu-county-hi').limits.baseline).toBe(1_283_100)
  })

  it('gives a whole state the lowest limits in it, and no lower', () => {
    for (const s of countyData.states as unknown as (string | number)[][]) {
      const mine = counties.filter((c) => c[2] === s[0])
      for (const column of [10, 11]) expect(s[column], `${s[0]} ${countyData.columns[column]}`).toBe(Math.min(...mine.map((c) => c[column] as number)))
    }
    expect(place('dc').limits).toMatchObject({ conforming: 1_283_100, fha: 1_283_100 })
    expect(place('tx').limits).toMatchObject({ conforming: 855_400, fha: 556_010 })
  })
  it('follows Vermont, which taxes the part of a price above $200,000 more', () => {
    // 0.5% up to there and 1.47% above it. Texas has no such tax. What title companies charge there as here goes by the loan, not the price.
    expect(place('vt').closing.transfer).toEqual([{ rate: 0.005, exempt: 0 }, { rate: 0.0097, exempt: 200_000 }])
    expect(place('tx').closing.transfer).toEqual([{ rate: 0, exempt: 0 }])
    for (const [id, state] of [['vt', 'VT'], ['tx', 'TX']] as const) expect(place(id).closing.settlementRate).toBeCloseTo(RULES.closing.settlement[state][1] / 100, 9)
    // Puerto Rico has no state figures of its own.
    expect(place('pr').closing).toEqual(place('us').closing)
  })

  it('gives a usable answer everywhere', () => {
    for (const c of counties) {
      const { best } = evaluate(buyer(), placeOf(getArea(searchId(c))!), RATES)
      expect(best!.price > 150_000 && best!.price < 500_000, `${c[1]}, ${c[2]}: ${best?.price}`).toBe(true)
    }
  })
})

const searchId = (c: (typeof counties)[number]) => resolvePlace(`${c[1]}, ${c[2]}`).area!.id

describe('finding a place', () => {
  const first = (q: string) => searchPlaces(q)[0]
  it.each([
    ['aus', 'Austin, TX'], ['Austin', 'Austin, TX'], ['austin, mn', 'Austin, MN'], ['austin mn', 'Austin, MN'], ['san fr', 'San Francisco, CA'],
    ['st louis', 'St. Louis, MO'], ['Saint Paul', 'St. Paul, MN'], ['travis county', 'Travis County, TX'], ['texas', 'Texas'], ['brooklyn', 'Brooklyn, NY'],
    ['canon city', 'Cañon City, CO'], ['portland, maine', 'Portland, ME'], ['oregon city', 'Oregon City, OR'], ['washington dc', 'Washington, DC'], ['nashville', 'Nashville, TN'],
    ['fort wa', 'Fort Wayne, IN'], ['port washington', 'Port Washington, NY'], ['austin texas', 'Austin, TX'], ['ventura', 'Ventura, CA'], ['the bronx', 'Bronx, NY'], ['nyc', 'Brooklyn, NY'], ['new york', 'New York'],
  ])('%s -> %s', (q, label) => expect(first(q)?.label).toBe(label))

  it('finds ZIP codes as you type, and by themselves', () => {
    expect(searchPlaces('7870').every((m) => m.id.startsWith('7870'))).toBe(true)
    expect(first('78704')).toEqual({ id: '78704', label: '78704, TX', detail: 'Travis County' })
  })
  it('answers nonsense with nothing', () => {
    for (const q of ['', '   ', 'zzzzqx', '!!!', '99999', '<script>', 'x'.repeat(5_000)]) expect(searchPlaces(q), q.slice(0, 20)).toEqual([])
    expect(getArea('__proto__')).toBeNull()
    expect(getArea('constructor')).toBeNull()
  })
  it('gives every place an id that leads back to it', () => {
    for (const q of ['a', 'san', 'spring', 'lake', 'north', 'new']) for (const m of searchPlaces(q, 200)) expect(getArea(m.id)?.label, m.id).toBe(m.label)
  })
  it('settles free text, or says what it could mean', () => {
    expect(resolvePlace('Austin, TX').area?.fips).toBe('48453')
    expect(resolvePlace('Austin, Texas').area?.fips).toBe('48453')
    expect(resolvePlace('chicago').area?.label).toBe('Chicago, IL')
    expect(resolvePlace('78704-1234').area?.id).toBe('78704')
    expect(resolvePlace('TX').area?.label).toBe('Texas')
    const unsure = resolvePlace('Springfield')
    expect(unsure.area).toBeNull()
    expect('suggestions' in unsure && unsure.suggestions.map((m) => m.label)).toEqual(expect.arrayContaining(['Springfield, MO', 'Springfield, IL']))
    const poBox = resolvePlace('78711')
    expect('suggestions' in poBox && poBox.suggestions[0].id).toMatch(/^787/)
  })
  it.each([
    ['Boise, ID', 'Boise, ID'], ['boise', 'Boise, ID'], ['Boise City, OK', 'Boise City, OK'], ['Ventura, CA', 'Ventura, CA'], ['austin texas', 'Austin, TX'], ['Charleston West Virginia', 'Charleston, WV'],
    ['Port Washington, NY', 'Port Washington, NY'], ['Kansas City Kansas', 'Kansas City, KS'], ['Columbus in', 'Columbus, IN'], ['The Bronx, NY', 'Bronx, NY'], ['Texas, TX', 'Texas'], ['District of Columbia, DC', 'District of Columbia'],
    ['Loving County', 'Loving County, TX'], ['USA', 'United States'], ['New York', 'New York'], ['DC', 'District of Columbia'], ['Virginia', 'Virginia'], ['West Virginia', 'West Virginia'],
  ])('knows what "%s" means', (text, label) => expect(resolvePlace(text).area?.label).toBe(label))

  it.each([
    ['78704, TX', '78704'], ['Austin, TX 78704', '78704'], ['1600 Barton Springs Rd, Austin, TX 78704-1105', '78704'], ['1600 Barton Springs Rd, Apt 4, Austin, TX', 'austin-tx'],
    ['12345 Main St, Boise, ID', 'boise-id'], ['12345 Main St, Boise, ID 83702', '83702'], ['PO Box 1088, Austin, TX 78711', 'austin-tx'], ['78704 Texas', '78704'],
  ])('finds the place in "%s"', (text, id) => expect(resolvePlace(text).area?.id).toBe(id))

  it('offers the closest ZIP codes for one that only has post-office boxes', () => {
    const near = (zip: string) => Object.keys(zipRows).filter((z) => z.startsWith(zip.slice(0, 3))).sort((a, b) => Math.abs(+a - +zip) - Math.abs(+b - +zip)).slice(0, 5)
    for (const zip of ['78711', '10116', '60680']) {
      const r = resolvePlace(zip)
      expect(r.area, zip).toBeNull()
      const found = 'suggestions' in r ? r.suggestions.map((m) => m.id) : []
      expect(found.map((id) => Math.abs(+id - +zip)), zip).toEqual(near(zip).map((id) => Math.abs(+id - +zip)))
      expect(found.length, zip).toBe(5)
    }
    // Not the lowest numbers in that part of town, which come first in the list.
    expect(near('78711')[0]).not.toBe('78701')
  })

  it.each([['Ithaca, NY', 'City', 'Town'], ['Lockport, NY', 'City', 'Town'], ['Ephrata, PA', 'Borough', 'Township']])('asks which one is meant by "%s", where the %s is not much larger than the %s', (text, ...kinds) => {
    const [name, state] = text.split(', ')
    const r = resolvePlace(text)
    expect(r.area).toBeNull()
    expect('suggestions' in r && r.suggestions.map((m) => m.label)).toEqual(expect.arrayContaining(kinds.map((kind) => `${name} ${kind}, ${state}`)))
  })

  it('understands every ZIP code the way this app writes it', () => {
    const lost = Object.keys(zipRows).filter((zip) => resolvePlace(getArea(zip)!.label).area?.id !== zip || searchPlaces(getArea(zip)!.label)[0]?.id !== zip)
    expect(lost).toEqual([])
  })

  it.each(['New York, NY', 'New York City', 'NYC', 'new york ny'])('asks which borough for "%s"', (text) => {
    const r = resolvePlace(text)
    expect('suggestions' in r && r.suggestions.map((m) => m.label).sort()).toEqual(['Bronx, NY', 'Brooklyn, NY', 'Manhattan, NY', 'Queens, NY', 'Staten Island, NY'])
  })

  it('does not read a house number as a ZIP code', () => {
    // 78701 is downtown Austin and 10001 is in Manhattan, but nothing here says that is where these streets are.
    for (const street of ['78701 Congress Avenue', '10001 Main Street']) expect(resolvePlace(street).area, street).toBeNull()
  })

  it('does not mistake a region for a hamlet with its name', () => {
    // There is a Long Island in Kansas, with about 60 homes.
    const r = resolvePlace('Long Island')
    expect(r.area).toBeNull()
    expect(resolvePlace('Long Island, KS').area?.label).toBe('Long Island, KS')
    // Three states have a panhandle, and only one small town has the name.
    const only = resolvePlace('Panhandle')
    expect(only.area).toBeNull()
    expect(only.area === null && only.suggestions.map((m) => m.label)).toEqual(['Panhandle, TX'])
  })

  it('leads every city and county back to itself, or to a choice that does', () => {
    const lost: string[] = []
    const stateOf = new Map(counties.map((c) => [c[0], c[2]]))
    const all = [...(cityRows as unknown as [string, string, number][]).filter((c) => c[2] >= 300).map(([name, fips]) => [name, stateOf.get(fips), fips]), ...counties.map((c) => [c[1], c[2], c[0]])] as [string, string, string][]
    for (const [name, state, fips] of all) {
      const r = resolvePlace(`${name}, ${state}`)
      if (r.area ? r.area.state === state : r.suggestions.some((m) => resolvePlace(m.label).area?.fips === fips)) continue
      lost.push(`${name}, ${state}`)
    }
    expect(all.length).toBeGreaterThan(20_000)
    expect(lost).toEqual([])
  })

  it('tells two towns with one name apart by county', () => {
    const r = resolvePlace('El Cerrito, CA')
    expect('suggestions' in r && r.suggestions.map((m) => m.label)).toEqual(['El Cerrito, Contra Costa County, CA', 'El Cerrito, Riverside County, CA'])
    expect(resolvePlace('El Cerrito, Riverside County, CA').area?.county).toBe('Riverside County')
    expect(resolvePlace('Waukesha, WI').area?.county).toBe('Waukesha County')
    const w = resolvePlace('Washington')
    expect('suggestions' in w && w.suggestions.map((m) => m.label)).toEqual(expect.arrayContaining(['Washington state', 'Washington, DC']))
  })

  it('a ZIP code brings its own tax rate, except where the state re-taxes at sale', () => {
    const newBraunfels = getArea('78130')!
    expect(newBraunfels.tax).toEqual([[1.2809, 0]])
    expect(newBraunfels.others.map((o) => o.label)).toEqual(['Guadalupe County, TX'])
    const miamiBeach = getArea('33139')!
    expect(miamiBeach.ownerTaxPercent).toBe(0.9534)
    expect(miamiBeach.tax).toEqual(getArea('miami-dade-county-fl')!.tax)
  })
})

describe('towns and townships', () => {
  it.each([
    ['Edison, NJ', 'Edison, NJ', 'Middlesex County'], ['Edison Township, NJ', 'Edison, NJ', 'Middlesex County'], ['edison nj', 'Edison, NJ', 'Middlesex County'],
    ['Amherst, NY', 'Amherst, NY', 'Erie County'], ['Town of Amherst, NY', 'Amherst, NY', 'Erie County'], ['Upper Darby, PA', 'Upper Darby, PA', 'Delaware County'],
    ['Canton, MI', 'Canton, MI', 'Wayne County'], ['Canton Twp, MI', 'Canton, MI', 'Wayne County'], ['Clinton Township, MI', 'Clinton Township, MI', 'Macomb County'],
    ['Fairfield, CT', 'Fairfield, CT', 'Greater Bridgeport Planning Region'], ['Lower Merion, PA', 'Lower Merion, PA', 'Montgomery County'], ['Bensalem, PA', 'Bensalem, PA', 'Bucks County'],
    ['Brick, NJ', 'Brick, NJ', 'Ocean County'], ['Cherry Hill, NJ', 'Cherry Hill, NJ', 'Camden County'], ['Brookline, MA', 'Brookline, MA', 'Norfolk County'], ['Narragansett, RI', 'Narragansett, RI', 'Washington County'],
    ['Hamilton Township, Mercer County, NJ', 'Hamilton, Mercer County, NJ', 'Mercer County'], ['Orange, NJ', 'City of Orange, NJ', 'Essex County'], ['Weymouth, MA', 'Weymouth Town, MA', 'Norfolk County'],
  ])('finds "%s"', (text, label, county) => {
    expect(resolvePlace(text).area).toMatchObject({ label, county })
    expect(searchPlaces(text).map((m) => m.label)).toContain(label)
  })

  it('asks when a name could mean two of them', () => {
    const asked = (text: string) => { const r = resolvePlace(text); return 'suggestions' in r ? r.suggestions.map((m) => m.label) : [r.area.label] }
    expect(asked('Hamilton, NJ')).toEqual(['Hamilton, Mercer County, NJ', 'Hamilton, Atlantic County, NJ'])
    expect(asked('Cherry Hill').slice(0, 2)).toEqual(['Cherry Hill, NJ', 'Cherry Hill, VA'])
    // A village and the town around it, and a borough inside a township: different bills on the same mail.
    expect(asked('Ossining, NY').sort()).toEqual(['Ossining Town, NY', 'Ossining Village, NY'])
    expect(asked('Doylestown, PA').sort()).toEqual(['Doylestown Borough, PA', 'Doylestown Township, PA'])
    // Every one of them, or the right one may be missing.
    const many = asked('Washington Township, PA')
    expect(many.length).toBeGreaterThan(20)
    for (const label of many) expect(label).toMatch(/^Washington Township, .+ County, PA$/)
    expect(asked('Washington, PA')).toEqual(expect.arrayContaining([...many, 'Washington, Washington County, PA']))
  })
  it('narrows the list by state or county, as soon as either is begun', () => {
    const labels = (q: string) => searchPlaces(q).map((m) => m.label)
    expect(labels('austin, t')[0]).toBe('Austin, TX')
    expect(labels('Austin, min')).toEqual(['Austin, MN'])
    expect(labels('washington township, berk')).toEqual(['Washington Township, Berks County, PA'])
    expect(labels('Washington Township, Berks County, PA')).toEqual(['Washington Township, Berks County, PA'])
    expect(labels('hamilton, mercer county, n')).toEqual(['Hamilton, Mercer County, NJ', 'Hamilton Square, NJ'])
    expect(labels('austin,')).toEqual(labels('austin'))
    expect(labels('Brooklyn, New York City, NY')).toContain('Brooklyn, NY')
    expect(labels('austin, zz')).toEqual([])
  })
  it('does not ask when one is clearly meant', () => {
    // The city of Flint, not the township beside it, which nobody calls just "Flint".
    expect(resolvePlace('Flint, MI').area).toMatchObject({ label: 'Flint, MI', id: 'flint-mi' })
    expect(resolvePlace('Flint Township, MI').area).toMatchObject({ label: 'Flint Township, MI', county: 'Genesee County' })
    expect(resolvePlace('Kalamazoo, MI').area?.id).toBe('kalamazoo-mi')
  })
  it('does not take a township it has no figures for to be the city with its name', () => {
    // Ohio has townships called Springfield, but only the cities and villages of Ohio are listed.
    const r = resolvePlace('Springfield Township, OH')
    expect(r.area).toBeNull()
    expect('suggestions' in r && r.suggestions.map((m) => m.label)).toContain('Springfield, OH')
  })

  it('writes every place in a way that leads back to it', () => {
    // Everything the search can answer with: each name starts with a letter.
    const all = new Map([...'abcdefghijklmnopqrstuvwxyz'].flatMap((c) => searchPlaces(c, 1e6)).map((m) => [m.id, m.label]))
    expect(all.size).toBeGreaterThan(39_000)
    const lost = [...all].filter(([id, label]) => resolvePlace(label).area?.id !== id || getArea(id)?.label !== label).map(([, label]) => label)
    expect(lost).toEqual([])
    expect(new Set(all.values()).size).toBe(all.size)
  })
  it('keeps the answers of the search small', () => {
    for (const q of ['s', 'san', 'washington', 'new', 'DC']) expect(JSON.stringify(searchPlaces(q)).length, q).toBeLessThan(1_000)
  })
})

describe('the ways people write a place', () => {
  const asked = (text: string) => { const r = resolvePlace(text); return 'suggestions' in r ? r.suggestions.map((m) => m.label) : [r.area.label] }

  it.each([
    // A country at the end changes nothing.
    ['Miami, FL, USA', 'miami-fl'], ['Austin, TX, United States', 'austin-tx'], ['Austin TX USA', 'austin-tx'], ['1600 Main St, Portland, OR 97204, USA', '97204'], ['Texas, USA', 'tx'], ['Chicago, USA', 'chicago-il'],
    // Saint, Fort and Mount, long or short.
    ['Port Saint Lucie, FL', 'port-st-lucie-fl'], ['East Saint Louis, IL', 'east-st-louis-il'], ['Sault Sainte Marie, MI', 'sault-ste-marie-mi'], ['Ste Genevieve, MO', 'ste-genevieve-mo'], ['North Ft Myers, FL', 'north-fort-myers-fl'], ['Rocky Mt, NC', 'rocky-mount-nc'],
    // With or without the space.
    ['LaGrange, IL', 'la-grange-il'], ['La Grange, GA', 'lagrange-ga'], ['De Kalb, IL', 'dekalb-il'], ['O Fallon, MO', 'ofallon-mo'], ['Coeur d Alene, ID', 'coeur-dalene-id'], ['Mc Allen, TX', 'mcallen-tx'],
  ])('knows "%s"', (text, id) => expect(resolvePlace(text).area?.id).toBe(id))
  it('knows them while they are being typed', () => {
    const first = (q: string) => searchPlaces(q)[0]?.label
    expect(['port saint l', 'north ft my', 'miami, fl, united s'].map(first)).toEqual(['Port St. Lucie, FL', 'North Fort Myers, FL', 'Miami, FL'])
  })

  it('asks when a small town shares its name with a county far larger', () => {
    // "Arapahoe, CO" used to be a town with about 40 homes. The county has 170,000.
    expect(asked('Arapahoe, CO')).toEqual(['Arapahoe County, CO', 'Arapahoe, Cheyenne County, CO'])
    expect(asked('Pima, AZ')).toEqual(['Pima County, AZ', 'Pima, Graham County, AZ'])
    for (const text of ['Nassau, NY', 'Lee, FL', 'Hamilton, IN', 'Maricopa, AZ', 'Fairfax, VA', 'Travis, TX', 'Cook, IL']) expect(asked(text)[0], text).toBe(text.replace(',', ' County,'))
    // Where the city is what people mean, it doesn't.
    for (const text of ['Orange, CA', 'Alameda, CA', 'Sonoma, CA', 'Dallas, TX', 'Jackson, MS', 'Philadelphia, PA']) expect(asked(text), text).toEqual([text])
  })

  it('lists a city that belongs to no county once', () => {
    for (const [text, label] of [['baltimore', 'Baltimore, MD'], ['st louis, mo', 'St. Louis, MO'], ['alexandria, va', 'Alexandria, VA'], ['carson city', 'Carson City, NV']]) {
      const same = searchPlaces(text, 50).filter((m) => m.label.toLowerCase().replace(/ city,/, ',') === label.toLowerCase().replace(/ city,/, ','))
      expect(same.map((m) => m.label), text).toEqual([label])
    }
    expect(searchPlaces('fairfax, va').map((m) => m.label).sort()).toEqual(['Fairfax County, VA', 'Fairfax Station, VA', 'Fairfax city, VA'])
    // Its name as a county still opens it, so old links work.
    expect(getArea('fairfax-city-va')).toMatchObject({ fips: '51600', label: 'Fairfax city, VA' })
    expect(resolvePlace('Baltimore city, MD').area?.id).toBe('baltimore-md')
  })
})

describe('a city in several counties', () => {
  it.each([
    // Where most of its people live, from the Census population file.
    ['berthoud-co', 'Larimer County'], ['hardeeville-sc', 'Jasper County'], ['grand-prairie-tx', 'Dallas County'], ['village-of-grosse-pointe-shores-mi', 'Wayne County'], ['stamford-tx', 'Jones County'],
    ['aurora-co', 'Arapahoe County'], ['kansas-city-mo', 'Jackson County'], ['atlanta-ga', 'Fulton County'], ['columbus-oh', 'Franklin County'],
  ])('%s is in %s', (id, county) => expect(getArea(id)?.county).toBe(county))
  it('gets the loan limits of the right county', () => expect(getArea('berthoud-co')?.fha).toBe(634_800))
  it('says which other counties it reaches into, where that matters', () => {
    const also = (id: string) => areaNotes(getArea(id)!).map((n) => n.text).find((t) => t.includes('also reaches into'))
    expect(also('erie-co')).toBe('Erie also reaches into Boulder County, CO. Check which county the home is in, because taxes, insurance and loan limits can differ.')
    // Nearly all of it is in one county, and loans have the same limits in the others.
    expect(also('aurora-co')).toBeUndefined()
    expect(also('denver-co')).toBeUndefined()
  })
  it.each([
    ['belle-haven-va-51131', 'Belle Haven, Accomack County, VA'], ['bogue-chitto-ms-28099', 'Bogue Chitto, Kemper County, MS'], ['liberty-ok-40111', 'Liberty, Tulsa County, OK'],
    ['queen-anne-md-24041', "Queen Anne, Queen Anne's County, MD"], ['carson-nv', 'Carson City, NV'], ['tonawanda-town-ny', 'Tonawanda Town, NY'],
    ['echols-county-ga-13101', 'Echols County, GA'], ['webster-county-ga-13307', 'Webster County, GA'], ['greeley-county-ks-20071', 'Greeley County, KS'],
  ])('a link with the old id %s still opens %s', (id, label) => expect(getArea(id)?.label).toBe(label))
})

describe('a state by its two letters', () => {
  const labels = (q: string) => searchPlaces(q).map((m) => m.label)
  it('comes first for every state, with the other matches after it', () => {
    for (const { code } of STATES) for (const q of [code, code.toLowerCase()]) expect(searchPlaces(q)[0]?.id, q).toBe(code.toLowerCase())
    expect(labels('ME').slice(1)).toEqual(expect.arrayContaining(['Memphis, TN', 'Mesa, AZ']))
    expect(labels('TX')).toEqual(['Texas'])
  })
  it('finds Washington for DC, and both meanings of LA', () => {
    expect(labels('DC').slice(0, 2)).toEqual(['District of Columbia', 'Washington, DC'])
    expect(labels('LA').slice(0, 2)).toEqual(['Louisiana', 'Los Angeles, CA'])
  })
})

describe('notes', () => {
  const texts = (id: string) => areaNotes(getArea(id)!).map((n) => n.text).join(' ')
  it('explain where the numbers are weak', () => {
    expect(texts('miami-beach-fl')).toMatch(/resets a home to its market value.*pays 0\.91% of value.*15% to 40% above/)
    expect(texts('oglala-lakota-county-sd')).toMatch(/little or no property tax/)
    expect(texts('galveston-tx')).toMatch(/windstorm/)
    expect(texts('tx')).toMatch(/whole state/)
    expect(texts('us')).toMatch(/whole country/)
    expect(texts('loving-county-tx')).toMatch(/state average/)
    expect(texts('travis-county-tx')).toMatch(/homestead exemption to \$140,000/)
    expect(texts('hamilton-county-oh')).toBe('')
  })
  it('every state that resets taxes has a sentence for it', () => {
    for (const st of Object.keys(official.newBuyer)) expect(texts(st.toLowerCase()), st).not.toMatch(/undefined/)
  })
})

describe('night map', () => {
  it('places every light on the map, with a county and a believable value', () => {
    const lights = nightMap.counties.reduce((sum, c) => sum + (c[8] as number), 0)
    expect(lights).toBe(nightMap.x.length)
    expect(nightMap.y).toHaveLength(lights)
    expect(nightMap.value).toHaveLength(lights)
    // One light per 10,000 homes: the count should match the national total.
    const homes = (countyData.nation[13] as unknown as number[]).reduce((a, b) => a + b, 0)
    expect(Math.abs(lights * nightMap.homesPerLight - homes) / homes).toBeLessThan(0.02)
    for (let i = 0; i < lights; i++) {
      if (nightMap.x[i] < 0 || nightMap.x[i] > nightMap.width * 10 || nightMap.y[i] < 0 || nightMap.y[i] > nightMap.height * 10) throw new Error(`Light ${i} is off the map`)
    }
  })
  it('matches the national spread of home values', () => {
    const sorted = [...nightMap.value].sort((a, b) => a - b)
    const [values, index] = [countyData.nation[13] as unknown as number[], countyData.nation[4] as number]
    for (const q of [0.25, 0.5, 0.75]) {
      const ratio = (sorted[Math.floor(q * sorted.length)] * 1000) / valueAtShare(values, q, index)
      expect(ratio > 0.93 && ratio < 1.07, `${q}: ${ratio}`).toBe(true)
    }
  })
})

describe('a county by its Census number', () => {
  it('finds every county the night map can send someone to', () => {
    for (const [fips, name, state] of nightMap.counties as unknown as [string, string, string][]) {
      const area = getArea(`fips-${fips}`)
      expect(area?.fips, `${name}, ${state}`).toBe(fips)
      expect(area?.label).toBe(`${name}, ${state}`)
    }
    expect(getArea('fips-00000')).toBeNull()
    expect(getArea('fips-')).toBeNull()
  })
  it('knows what a typical home there is worth today', () => {
    const area = getArea('travis-county-tx')!
    expect(typicalValue(area)).toBeCloseTo(area.medianValue! * area.valueIndex, 6)
    expect(typicalValue({ ...area, medianValue: null })).toBeNull()
  })
})
