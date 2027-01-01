import townTaxes from '@/data/closing-taxes-towns.json'
import countyData from '@/data/places/counties.json'
import zipRows from '@/data/places/zips.json'
import type { ClosingTax } from '@/engine/closing-taxes'
import type { Area } from '@/engine/locations'
import {
  byFips, byId, byState, countiesCalled, countyLabel, countyOf, data, entries, idOfCounty, isIn, kindIn, meant, named, plain, readings, tight,
  type Entry, type Match, type Row, type Town,
} from './place-names'

/** Finds a location by name, ZIP code or id. Everything is read from files, so nothing leaves the server. */

export type { Match }
type Zip = [county: string, sharePercent: number, ownerTaxPercent: number | null, medianValue: number | null, others?: string[], town?: Town | null, closing?: string[]]

/** The years of the Census survey behind taxes and home values, like "2020-2024". */
export const SURVEY_YEARS = countyData.about.vintage.survey
const zips = zipRows as unknown as Record<string, Zip>
/** The survey's way of saying more than $2,000,000, and more than $10,000 a year. */
const [TOP_VALUE, TOP_TAX] = [2_000_001, 10_001]
/** Its typical bill is over $10,000 as well, and no official rate fits. So its rate, typed into `official-tax.json`, is only the lowest that fits. */
const MANHATTAN = '36061'

/** Towns that tax buyers at their own rate, by Census number, and their names by county, the largest first. */
const closingTaxes = new Map<string, ClosingTax & { name: string }>()
const closingTowns = new Map<string, string[]>()
for (const { id, counties, source: _, ...tax } of townTaxes.towns as unknown as (ClosingTax & { id: string; name: string; counties: string[]; source?: string })[]) {
  closingTaxes.set(id, tax)
  for (const c of counties) closingTowns.set(c, [...(closingTowns.get(c) ?? []), tax.name])
}

/** Everything one row says. `county` is given for a city or ZIP code, which starts out with all its county has. */
function areaFrom(row: Row, id: string, label: string, county: string | null = null): Area {
  const [code, , state, medianValue, valueIndex, ownerTaxPercent, taxBasis, tax, premium, premiumValue, conforming, fha, dues, values, residentTax] = row
  return {
    id, label, county, fips: byFips.has(code) ? code : null, state, medianValue, valueIndex, ownerTaxPercent, taxBasis, tax,
    ...(code === MANHATTAN ? { taxOver: true as const } : {}), ...(residentTax ? { residentTax } : {}), premium, premiumValue, conforming, fha, dues, values, others: [],
    ...(county === null && closingTowns.has(code) ? { closingTowns: closingTowns.get(code) } : {}),
  }
}

/**
 * Puts in the figures a city or ZIP code has for itself, and says whose the others are. `closing` lists the towns that tax
 * buyers at their own rate there: first the one that counts, or '', and then any that only holds some of the homes.
 */
function withOwn(area: Area, value: number | null = null, ownerTax: number | null = null, town: Town | null = null, others: string[] = [], [closing, ...partly]: string[] = []): Area {
  const from = area.county!
  const out: Area = { ...area, others: others.map((f) => ({ id: idOfCounty(f)!, label: countyLabel(byFips.get(f)!) })) }
  if (value === null) out.valueFrom = from
  else out.medianValue = Math.min(value, TOP_VALUE - 1)
  if (value === TOP_VALUE) out.valueOver = true

  // Where the typical bill is over $10,000, the rate is at least that much of the typical home.
  const rate = ownerTax === TOP_TAX ? Math.round(1e10 / out.medianValue!) / 1e4 : ownerTax
  if (rate === null || (ownerTax === TOP_TAX && rate <= area.ownerTaxPercent)) Object.assign(out, { ownerTaxFrom: from, taxFrom: from })
  else {
    out.ownerTaxPercent = rate
    // The county's may be a minimum where this one isn't.
    delete out.taxOver
    // Where the state re-taxes a home at sale, the survey only describes current owners.
    if (area.taxBasis === 'reset') out.taxFrom = from
    else {
      // A credit in dollars exempts more of the price where the rate is lower.
      const [percent, exempt] = area.tax[0]
      Object.assign(out, { taxBasis: 'survey', tax: [[rate, Math.round((percent * exempt) / rate)]], ...(ownerTax === TOP_TAX ? { taxOver: true } : {}) })
    }
  }
  if (town) {
    const [name, percent, lowest, highest] = town
    out.tax = [[percent, 0]]
    if (name) out.taxFrom = name
    else delete out.taxFrom
    if (lowest && highest) out.taxRange = [lowest, highest]
  }
  if (closing) out.closingTax = closingTaxes.get(closing)
  if (partly.length) out.closingTowns = partly.map((id) => closingTaxes.get(id)!.name)
  return out
}

function zipArea(zip: string): Area | null {
  const found = zips[zip]
  if (!found) return null
  const [fips, , ownerTax, value, others, town, closing] = found
  const county = byFips.get(fips)!
  return withOwn(areaFrom(county, zip, `${zip}, ${county[2]}`, county[1]), value, ownerTax, town, others, closing)
}

function entryArea({ id, label, state, fips, row }: Entry): Area {
  if (!fips) return areaFrom(state ? byState.get(state)! : data.nation, id, label)
  const county = byFips.get(fips)!
  if (!row) return areaFrom(county, id, label)
  const area = areaFrom(county, id, label, county[1])
  return row.length === 4 ? area : withOwn(area, row[4], row[5], row[6], row[7], row[8])
}

/** Takes an id, a ZIP code, or "fips-48453" for a county by its Census number. */
export function getArea(id: string): Area | null {
  const key = id.trim().toLowerCase()
  if (/^\d{5}$/.test(key)) return zipArea(key)
  const entry = byId.get((key.startsWith('fips-') && idOfCounty(key.slice(5))) || key)
  return entry ? entryArea(entry) : null
}

/** Every county, for asking where a budget goes furthest. `states` narrows it. */
export const countyAreas = (states: string[] = []): Area[] =>
  data.counties.filter((c) => !states.length || states.includes(c[2]!)).map((c) => areaFrom(c, idOfCounty(c[0])!, countyLabel(c)))

export const STATES = data.states.map((s) => ({ code: s[0], name: s[1] }))

const stateNames = new Map(data.states.flatMap((s) => [[s[0].toLowerCase(), s[0]], [plain(s[1]!), s[0]]]))

interface Parts { name: string; state: string; county?: string }

/** Reads a state off the end: "Springfield, MO", "austin tx", "El Cerrito, Riverside County, CA". null if there is none. */
function split(text: string): Parts | null {
  const comma = text.lastIndexOf(',')
  if (comma !== -1) {
    const state = stateNames.get(plain(text.slice(comma + 1)))
    if (!state) return null
    const [name, county] = text.slice(0, comma).split(',').map(plain)
    return { name: cityOf(name, state), state, county }
  }
  const words = plain(text).split(' ')
  // The longest state name first, or "west virginia" would read as Virginia.
  for (const n of [3, 2, 1]) {
    const state = words.length > n ? stateNames.get(words.slice(-n).join(' ')) : undefined
    if (state) return { name: cityOf(words.slice(0, -n).join(' '), state), state }
  }
  return null
}
/** Everyone writes "New York, NY" for the city. "Texas, TX" is still the state. */
const cityOf = (name: string, state: string) => (state === 'NY' && name === 'new york' ? 'new york city' : name)

const COUNTRY = ['usa', 'united states of america']
/** Takes the country off the end of "Austin, TX, USA", and off "Austin, TX, U", where it has only been begun. "USA" alone stays. */
function withoutCountry(text: string): string {
  const [, before, last] = /^(.+),([^,]*)$/.exec(text) ?? []
  const begun = before && plain(last) && COUNTRY.some((c) => c.startsWith(plain(last)))
  if (begun && (split(before) || zipIn(before))) return before.trim()
  const left = text.replace(/[\s,]+(u\.?s\.?(a\.?)?|united states( of america)?)$/i, '')
  return plain(left) && plain(left) !== 'the' ? left : text
}

const asMatch = ({ id, label, detail }: Entry): Match => ({ id, label, detail })
const zipMatch = (zip: string): Match => ({ id: zip, label: `${zip}, ${byFips.get(zips[zip][0])![2]}`, detail: byFips.get(zips[zip][0])![1] })
const zipCodes = Object.keys(zips)

function find(name: string, limit: number, here: (e: Entry) => boolean = () => true): Match[] {
  const scored: { entry: Entry; rank: number }[] = []
  const typed = readings(name)
  for (const entry of entries) {
    const ways = [entry.key, entry.full, ...entry.also]
    const rank = typed.some((n) => ways.includes(n)) ? 0
      : typed.some((n) => ways.some((w) => w.startsWith(n))) ? 1 : typed.some((n) => entry.key.includes(` ${n}`)) ? 2 : -1
    if (rank >= 0 && here(entry)) scored.push({ entry, rank })
  }
  // "Springfield Township", in a state where only cities are listed: the city may still be what they need.
  const bare = kindIn(name)
  if (!scored.length && bare.kind) return find(bare.name, limit, here)
  // "LaGrange, IL" is La Grange.
  if (!scored.length) for (const entry of entries) if (tight(entry.key).startsWith(tight(name)) && here(entry)) scored.push({ entry, rank: 1 })
  // A big city that starts with the text beats a hamlet that matches it exactly.
  const weight = ({ entry, rank }: { entry: Entry; rank: number }) => Math.log10(entry.size + 1) - rank * 1.5
  return scored.sort((a, b) => weight(b) - weight(a)).slice(0, limit).map((s) => asMatch(s.entry))
}

/** The ZIP code in "Austin, TX 78704", in a whole address, and in "78704, TX", which is how this app writes one. */
function zipIn(query: string): { zip: string; rest: string } | null {
  const end = /^(.*?)[\s,]*\b(\d{5})(?:-\d{4})?$/.exec(query)
  if (end) return { zip: end[2], rest: end[1] }
  // At the front it could also be a house number, unless only a state comes after it.
  const front = /^(\d{5})(?:-\d{4})?[\s,]+([a-z. ]+)$/i.exec(query)
  return front && stateNames.has(plain(front[2])) ? { zip: front[1], rest: '' } : null
}

export function searchPlaces(text: string, limit = 8): Match[] {
  const query = withoutCountry(text.trim().slice(0, 120))
  if (/^\d{1,5}$/.test(query)) return zipCodes.filter((z) => z.startsWith(query)).slice(0, limit).map(zipMatch)
  const zip = zipIn(query)?.zip
  if (zip && Object.hasOwn(zips, zip)) return [zipMatch(zip)]
  const whole = plain(query)
  if (!whole) return []
  const parts = split(query)
  if (parts && query.includes(',')) {
    // What stands in the middle is not always a county: "Brooklyn, New York City, NY".
    const found = parts.county ? find(parts.name, limit, isIn(parts.state, parts.county)) : []
    return found.length ? found : find(parts.name, limit, isIn(parts.state))
  }
  // Still typing: "austin, te", or "washington township, berks" for one of 23 in Pennsylvania.
  const [name, ...rest] = query.split(',').map(plain)
  if (rest.length) return find(name, limit, (e) => rest.every((r) => [e.state ?? '', byState.get(e.state!)?.[1] ?? '', countyOf(e)].some((w) => plain(w).startsWith(r))))
  // "Port Washington" and "Fort Wa" are names. Only when nothing matches is the end of it a state.
  const found = find(whole, limit)
  // Two letters on their own are a state first, and still the start of a name.
  const state = /^[a-z]{2}$/.test(whole) ? byId.get(whole) : undefined
  if (state) return [asMatch(state), ...found.filter((m) => m.id !== state.id)].slice(0, limit)
  return found.length || !parts ? found : find(parts.name, limit, isIn(parts.state))
}

/** Without a state, a place this small is more likely a coincidence than what was meant. */
const SMALL = 2_000

/** For agents: turn whatever text they have into one place, or say which ones it could be. */
export function resolvePlace(text: string): { area: Area } | { area: null; suggestions: Match[] } {
  const query = withoutCountry(text.trim())
  const direct = getArea(query)
  if (direct) return { area: direct }
  const inside = zipIn(query)
  if (inside) {
    const { zip, rest } = inside
    const area = zipArea(zip)
    if (area) return { area }
    // PO-box ZIP codes have no homes, so no data. The town will do, or the neighbors with the same first three digits.
    if (rest) return resolvePlace(rest)
    const near = zipCodes.filter((z) => z.startsWith(zip.slice(0, 3))).sort((a, b) => Math.abs(+a - +zip) - Math.abs(+b - +zip))
    return { area: null, suggestions: near.slice(0, 5).map(zipMatch) }
  }
  const parts = split(query)
  // On its own, the name of a state is the state. Only Washington could as well be the city.
  const state = stateNames.get(plain(query))
  if (state && state !== 'WA') return { area: getArea(state)! }
  const whole = parts && query.includes(',') ? [] : named(plain(query))
  const asked: Partial<Parts> & { name: string } = whole.length || !parts ? { name: plain(query) } : parts
  const exact = named(asked.name, asked.state, asked.county)
  const counties = asked.county ? [] : countiesCalled(asked.name, asked.state)
  const found = meant(exact, counties)
  if (found && (!whole.length || found.size >= SMALL || / county$/.test(found.key))) return { area: entryArea(found) }
  // All of them where the state is known, so that the right one is always there. Pennsylvania has 24 Washingtons.
  const called = [...exact, ...counties].sort((a, b) => b.size - a.size)
  const suggestions = exact.length && called.length > 1 ? (asked.state ? called : called.slice(0, 6)).map(asMatch) : searchPlaces(query, 6)
  // With a street in front, the place is whatever comes after it.
  if (!suggestions.length && query.split(',').length > 2) return resolvePlace(query.slice(query.indexOf(',') + 1))
  return { area: null, suggestions }
}
