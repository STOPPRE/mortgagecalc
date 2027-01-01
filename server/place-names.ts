import cityRows from '@/data/places/cities.json'
import countyData from '@/data/places/counties.json'
import type { TaxBasis } from '@/engine/locations'

/** Every place the app knows, with an id for links and a label that no other place has. */

export type Row = [
  id: string, name: string, state: string | null, medianValue: number | null, valueIndex: number, ownerTaxPercent: number,
  taxBasis: TaxBasis, tax: [number, number][], premium: number, premiumValue: number, conforming: number, fha: number,
  dues: number | null, values: number[], residentTax?: [number, number][],
]
/** What all taxes in a Maryland or Michigan town come to, and the least and most where homes in it differ. No name: the place's own. */
export type Town = [name: string, percent: number, lowest?: number, highest?: number]
/** A row that stops after the kind is a whole county by itself. */
type City = [
  name: string, county: string, homes: number, kind: number,
  medianValue?: number | null, ownerTaxPercent?: number | null, town?: Town | null, others?: string[], closing?: string[],
]

export interface Match {
  id: string
  label: string
  /** The county, unless the label already names it. */
  detail: string
}
export interface Entry extends Match {
  name: string
  /** The name as people type it, alone and with what the place calls itself: "edison", "edison township". */
  key: string
  full: string
  also: string[]
  state: string | null
  fips: string | null
  /** Bigger places come first. */
  size: number
  /** Cities and towns only. */
  kind?: string
  row?: City
}

export const data = countyData as unknown as { nation: Row; states: Row[]; counties: Row[] }
export const byFips = new Map(data.counties.map((c) => [c[0], c]))
export const byState = new Map(data.states.map((s) => [s[0], s]))
export const countyLabel = (row: Row) => `${row[1]}, ${row[2]}`

const letters = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '')
const LONG: Record<string, string> = { st: 'saint', ste: 'saint', sainte: 'saint', ft: 'fort', mt: 'mount' }
/** "Cañon City" and "canon  city" are the same search. So are "Port St. Lucie" and "Port Saint Lucie". */
export const plain = (text: string) => letters(text).replace(/\b(st|ste|sainte|ft|mt) /g, (_, word: string) => `${LONG[word]} `)
/** The last word may be only begun: "port st" is on its way to "Port Stanley" as much as to "Port St. Lucie". */
export const readings = (name: string) => {
  const at = name.lastIndexOf(' ') + 1
  const long = LONG[name.slice(at)]
  return long ? [name, name.slice(0, at) + long] : [name]
}
/** Ids are in links, so they stay as they were first written, with short words made long only at the front. */
const slug = (...parts: string[]) =>
  letters(parts.join(' ')).replace(/^(st|saint) /, 'saint ').replace(/^(ft|fort) /, 'fort ').replace(/^(mt|mount) /, 'mount ').replace(/ /g, '-')

/** What a place calls itself, numbered as in scripts/data/geography.mjs. The first has no government of its own. */
const KINDS = ['', 'City', 'Town', 'Village', 'Borough', 'Township', 'Plantation']
const KIND_WORDS: Record<string, string> = { ...Object.fromEntries(KINDS.slice(1).map((k) => [k.toLowerCase(), k])), twp: 'Township', boro: 'Borough' }
/** These surround villages and cities rather than being one. */
const isTown = (e: Entry) => e.kind === 'Township' || e.kind === 'Plantation' || (e.kind === 'Town' && NEW_ENGLAND_AND_NEW_YORK.includes(e.state!))
const NEW_ENGLAND_AND_NEW_YORK = ['NY', 'CT', 'MA', 'RI', 'NH', 'VT', 'ME']

/** Other things people call a place. New York City is five counties, each with its own costs, so it stays five answers. */
const ALSO: Record<string, string[]> = {
  us: ['usa', 'united states of america', 'america', 'national'],
  wa: ['washington'],
  'washington-dc': ['dc'],
  'los-angeles-ca': ['la'],
  ...Object.fromEntries(['manhattan-ny', 'brooklyn-ny', 'queens-ny', 'bronx-ny', 'staten-island-ny'].map((id) => [id, ['new york city', 'nyc']])),
}
/** "City of Orange" is Orange, and "Weymouth Town" is Weymouth, a city in Massachusetts. */
const short = (key: string, state: string, kind: string) =>
  key.replace(/^(city|town|village) of /, '').replace(state === 'MA' && kind === 'City' ? / town$/ : /$^/, '')

export const entries: Entry[] = []
export const byId = new Map<string, Entry>()
/** Every place with a given name, biggest first. */
const byName = new Map<string, Entry[]>()
/** The same names without their spaces: "La Grange" is as often written "LaGrange". */
const byTightName = new Map<string, Entry[]>()
export const tight = (name: string) => name.replace(/ /g, '')
/** Every county, parish and so on by the name before that word, biggest first: "arapahoe". */
const byCounty = new Map<string, Entry[]>()
const countyWord = / (county|parish|city and borough|borough|census area|municipality|municipio|planning region)$/
/** Gives the place the first of these ids that is free. The order must not change, or saved links would open other places. */
function add(ids: string[], entry: Omit<Entry, 'id' | 'key' | 'full' | 'also'>, hidden = false) {
  const id = ids.find((i) => !byId.has(i))
  if (!id) throw new Error(`No id left for ${entry.label}`)
  const { name, state, kind } = entry
  const key = plain(name)
  const also = [...(ALSO[id] ?? []), ...(kind !== undefined && short(key, state!, kind) !== key ? [short(key, state!, kind)] : [])]
  const full: Entry = { ...entry, id, key, full: kind ? `${key} ${kind.toLowerCase()}` : key, also }
  byId.set(id, full)
  if (hidden) return full
  entries.push(full)
  const put = (map: Map<string, Entry[]>, n: string) => map.set(n, [...(map.get(n) ?? []), full])
  for (const n of [key, ...also]) put(byName, n)
  for (const n of new Set([key, ...also].map(tight))) put(byTightName, n)
  if (full.fips && kind === undefined && countyWord.test(key)) put(byCounty, key.replace(countyWord, ''))
  return full
}

const homes = (row: Row) => row[13].reduce((a, b) => a + b, 0)
add(['us'], { name: 'United States', label: 'United States', detail: 'National average', state: null, fips: null, size: 1e9 })
for (const s of data.states) {
  // "Washington" alone could be the city.
  const name = s[0] === 'WA' ? 'Washington state' : s[1]
  add([s[0].toLowerCase()], { name, label: name, detail: 'State average', state: s[0], fips: null, size: homes(s) })
}
for (const row of cityRows as unknown as City[]) {
  const [name, fips, size, kindNumber] = row
  const [, county, state] = byFips.get(fips)!
  const kind = KINDS[kindNumber]
  const [plainId, withKind] = [slug(name, state!), slug(name, kind, state!)]
  add([plainId, `${plainId}-${fips}`, withKind, `${withKind}-${fips}`], { name, label: `${name}, ${state}`, detail: county, state, fips, size, kind, row })
}
const countyId = new Map<string, string>()
const wholeCounty = new Set(entries.filter((e) => e.row?.length === 4).map((e) => e.fips))
for (const c of data.counties) {
  const id = slug(countyLabel(c))
  // The District of Columbia is a county too, and so is "Fairfax city", but people mean the place, not a second copy of it.
  const copy = c[2] === 'DC' || (c[1].endsWith(' city') && wholeCounty.has(c[0]))
  const entry = add([id, `${id}-${c[0]}`], { name: c[1], label: countyLabel(c), detail: byState.get(c[2]!)![1], state: c[2], fips: c[0], size: homes(c) }, copy)
  countyId.set(c[0], entry.id)
}
export const idOfCounty = (fips: string) => countyId.get(fips)

/** Ids in links from before 2027 whose place has another one now: its county was wrong, or it was listed twice. */
const MOVED: Record<string, string> = {
  'belle-haven-va-51131': 'belle-haven-va-51001', 'bogue-chitto-ms-28099': 'bogue-chitto-ms-28069',
  'liberty-ok-40111': 'liberty-ok-40143', 'queen-anne-md-24041': 'queen-anne-md-24035',
  'carson-nv': 'carson-city-nv', 'tonawanda-town-ny': 'tonawanda-ny-36029',
  'echols-county-ga-13101': 'echols-county-ga', 'webster-county-ga-13307': 'webster-county-ga', 'greeley-county-ks-20071': 'greeley-county-ks',
}
for (const [old, id] of Object.entries(MOVED)) byId.set(old, byId.get(id)!)
// The list of cities keeps its order for the ids alone, so anything that wants the largest first sorts for itself.
entries.sort((a, b) => b.size - a.size)
for (const map of [byName, byTightName, byCounty]) for (const list of map.values()) list.sort((a, b) => b.size - a.size)

/** Counties people may mean by a name alone, biggest first: "Arapahoe, CO". */
export const countiesCalled = (name: string, state?: string) => (byCounty.get(name) ?? []).filter((e) => !state || e.state === state)

/** So much bigger that it is what people mean, unless they say otherwise. */
const MUCH = 10
/**
 * The one place meant by a name, out of all that have it, biggest first. null if only a person can say. `counties` have the
 * same name before the word "County": the hamlet of Arapahoe is far from Arapahoe County, which has 1,600 times its homes.
 */
export function meant(list: Entry[], counties: Entry[] = []): Entry | null {
  const [top, ...rest] = list
  if (!top) return null
  const figures = (e: Entry) => JSON.stringify(e.row?.slice(4))
  const clear = rest.every((o) => (top.fips && top.fips === o.fips
    // The city of Flint, not the township beside it. But a village and the town around it share their mail.
    ? (!isTown(top) && top.size >= o.size * 2) || figures(top) === figures(o)
    : top.size >= o.size * MUCH))
    // The city of Orange is inside Orange County, so taking one for the other changes little.
    && counties.every((c) => c.fips === top.fips || c.size < top.size * MUCH)
  return clear ? top : null
}

export const countyOf = (e: Entry) => (e.fips ? byFips.get(e.fips)![1] : '')
/** Whether a place is in that state, and in "Berks County" or just "Berks". */
export const isIn = (state?: string, county?: string) => (e: Entry) => {
  const own = plain(countyOf(e))
  return (!state || e.state === state) && (!county || county === own || county === own.replace(countyWord, ''))
}

/** Every place called this, biggest first. "Clinton Township" and "Town of Amherst" say which kind. */
export function named(text: string, state?: string, county?: string): Entry[] {
  const here = isIn(state, county)
  const { name, kind } = kindIn(text)
  for (const map of [byName, byTightName]) {
    const all = (n: string) => readings(n).flatMap((r) => map.get(map === byName ? r : tight(r)) ?? []).filter(here)
    const exact = all(text)
    if (exact.length) return exact
    const ofKind = kind ? all(name).filter((e) => wordFor(e) === kind) : []
    if (ofKind.length) return ofKind
  }
  return []
}
/** Places without a government have no word of their own, and people call them villages. */
const wordFor = (e: Entry) => e.kind || 'Village'
/** "clinton twp" -> "clinton", a township. "town of amherst" -> "amherst", a town. */
export function kindIn(text: string): { name: string; kind?: string } {
  const [, first, rest] = /^(\w+) of (.+)$/.exec(text) ?? []
  if (rest && KIND_WORDS[first]) return { name: rest, kind: KIND_WORDS[first] }
  const at = text.lastIndexOf(' ')
  const kind = at > 0 ? KIND_WORDS[text.slice(at + 1)] : undefined
  return kind ? { name: text.slice(0, at), kind } : { name: text }
}

// Places that share a name and a state get labels with more in them: the kind of place, the county, or both.
const sharing = new Map<string, Entry[]>()
for (const e of entries) if (e.kind !== undefined) sharing.set(`${e.key} ${e.state}`, [...(sharing.get(`${e.key} ${e.state}`) ?? []), e])
for (const group of sharing.values()) {
  const counties = countiesCalled(group[0].key, group[0].state!)
  if (group.length === 1 && !counties.length) continue
  group.sort((a, b) => b.size - a.size)
  const top = meant(group)
  const called = (e: Entry) => {
    const besides = group.filter((o) => o !== e && o.kind !== e.kind)
    // Nobody leaves out the word "township" where a city or village has the same name.
    const needsKind = isTown(e) && besides.some((o) => !isTown(o)) ? true : e !== top && besides.some((o) => o.fips === e.fips)
    return needsKind ? `${e.name} ${wordFor(e)}` : e.name
  }
  const names = group.map(called)
  group.forEach((e, i) => {
    // What the label would find on its own, as `named` reads it.
    const alone = (names[i] === e.name ? meant(group, counties) : meant(group.filter((o) => wordFor(o) === wordFor(e)))) === e
    const county = countyOf(e)
    e.label = [...(alone ? [names[i]] : county === `${e.name} city` ? [county] : [names[i], county]), e.state].join(', ')
    if (!alone) e.detail = ''
  })
}
