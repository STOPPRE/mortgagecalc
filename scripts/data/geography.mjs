// Which places there are, which county each belongs to, and where homes are.
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { CACHE, file, table } from './census.mjs'

const REL = 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_tract20_natl.txt'
const CENTERS = 'https://www2.census.gov/geo/docs/reference/cenpop2020/tract/CenPop2020_Mean_TR.txt'
const GAZETTEER = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_'
const PEOPLE = 'https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/cities/totals/sub-est2025.csv'

const rows = (text, by) => text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(by).map((c) => c.trim()))
export async function gazetteer(kind) {
  await file(`2024_Gaz_${kind}_national.zip`, `${GAZETTEER}${kind}_national.zip`)
  const text = execFileSync('unzip', ['-p', `${CACHE}2024_Gaz_${kind}_national.zip`], { maxBuffer: 1e8 }).toString('utf8')
  const [head, ...body] = rows(text, '\t')
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}

export const countyNames = async () => new Map((await gazetteer('counties')).map((c) => [c.GEOID, { name: c.NAME, state: c.USPS }]))

/** Tracts with their homes and centre of population. Connecticut's tracts kept their numbers but moved to new counties in 2022. */
export async function tracts() {
  const homes = await table('b25003', 'tract', ['E001', 'E002'])
  const bySuffix = new Map()
  for (const id of homes.keys()) if (id.startsWith('09')) bySuffix.set(id.slice(5), [...(bySuffix.get(id.slice(5)) ?? []), id])
  /** 2020 tract code -> the code used by the survey. */
  const current = (id) => {
    if (homes.has(id)) return id
    const found = id.startsWith('09') ? bySuffix.get(id.slice(5)) : undefined
    return found?.length === 1 ? found[0] : null
  }
  const centers = new Map()
  for (const [st, co, tract, , lat, lon] of rows((await file('CenPop2020_Mean_TR.txt', CENTERS)).toString('utf8'), ',').slice(1)) {
    const id = current(st + co + tract)
    if (id) centers.set(id, [Number(lon), Number(lat)])
  }
  return { homes, centers, current }
}

/** The tracts each ZIP code area reaches into, with the land they share. */
export async function zipTracts({ current }) {
  const [head, ...body] = rows((await file('zcta_tract.txt', REL)).toString('utf8'), '|')
  const [z, t, part] = ['GEOID_ZCTA5_20', 'GEOID_TRACT_20', 'AREALAND_PART'].map((name) => head.indexOf(name))
  const out = new Map()
  for (const r of body) {
    if (!r[z]) continue
    if (!out.has(r[z])) out.set(r[z], [])
    out.get(r[z]).push({ county: (current(r[t]) ?? r[t]).slice(0, 5), area: Number(r[part]) })
  }
  return out
}

/** Homes in each ZIP code area, by county and by the towns with a tax of their own, counted block by block. Made by zip-homes.py. */
export const zipHomes = async () => JSON.parse(await readFile(new URL('zip-homes.json', import.meta.url), 'utf8'))

/** ZIP code areas -> counties, by where the homes are. The few that had none go to the county with most of their land. */
export function zipCounties(byZip, counted) {
  const out = new Map()
  for (const [zip, parts] of byZip) {
    const homes = counted.counties[zip] ?? []
    const total = homes.reduce((sum, [, n]) => sum + n, 0)
    const land = new Map()
    for (const p of total ? [] : parts) land.set(p.county, (land.get(p.county) ?? 0) + p.area)
    const [county, most] = total ? homes[0] : [...land].sort((a, b) => b[1] - a[1])[0]
    // A handful of homes across a line is no reason to warn anyone.
    out.set(zip, { county, homes: total, share: total ? most / total : 1, others: homes.slice(1).filter(([, n]) => n / total >= 0.02).map(([id]) => id) })
  }
  return out
}

/** What a place calls itself, by the last word of its Census name. The server spells these out, so only add at the end. */
const KINDS = ['', 'city', 'town', 'village', 'borough', 'township', 'plantation']
const SUFFIX = / (city and borough|metropolitan government|metro government|unified government|consolidated government|urban county|metro township|city|town|village|borough|municipality|CDP|comunidad|zona urbana|corporation|charter township|township|plantation)$/
export function placeName(full, state) {
  const plain = full.replace(/ \(balance\)$/, '')
  const suffix = SUFFIX.exec(plain)?.[1] ?? ''
  const kind = KINDS.indexOf(suffix.split(' ').at(-1))
  let name = plain.replace(SUFFIX, '').trim()
  // "Lynchburg, Moore County" and "Islamorada, Village of Islands" -> the first part.
  name = name.split(',')[0]
  // What people call it: "San Buenaventura (Ventura)" -> "Ventura".
  name = name.replace(/^.+ \((.+)\)$/, '$1')
  // Merged city-county governments: "Nashville-Davidson" -> "Nashville".
  const merged = { 'Nashville-Davidson': 'Nashville', 'Louisville/Jefferson County': 'Louisville', 'Lexington-Fayette': 'Lexington', 'Athens-Clarke County': 'Athens', 'Augusta-Richmond County': 'Augusta', 'Urban Honolulu': 'Honolulu', 'Macon-Bibb County': 'Macon', 'Butte-Silver Bow': 'Butte', 'Indianapolis city': 'Indianapolis', 'Anaconda-Deer Lodge County': 'Anaconda' }
  // Oklahoma has a real Boise City.
  if (state === 'ID' && name === 'Boise City') name = 'Boise'
  return { name: merged[name] ?? name, kind: Math.max(kind, 0) }
}

/** Place -> the counties it reaches into, the one with most of its people first. The survey's homes settle the places the population file leaves out. */
export async function placeCounties() {
  const [head, ...body] = rows((await file('sub-est2025.csv', PEOPLE)).toString('latin1'), ',')
  const [level, state, county, place] = ['SUMLEV', 'STATE', 'COUNTY', 'PLACE'].map((name) => head.indexOf(name))
  const bySize = (parts) => {
    const out = new Map()
    for (const [id, at, n] of parts.filter(([, , n]) => n > 0).sort((a, b) => b[2] - a[2])) out.set(id, [...(out.get(id) ?? []), at])
    return out
  }
  const homes = [...(await table('b25003', 'part', ['E001']))].map(([id, [n]]) => [id.slice(0, 7), id.slice(0, 2) + id.slice(7), n])
  const people = body.filter((r) => r[level] === '157').map((r) => [r[state] + r[place], r[state] + r[county], Number(r.at(-1))])
  return new Map([...bySize(homes), ...bySize(people)])
}

/** Where people give the town or township as their address. Elsewhere townships are lines on a map. */
const TOWN_STATES = ['NJ', 'PA', 'NY', 'MI', 'CT', 'MA', 'RI', 'NH', 'VT', 'ME']

/** Listed as "Tonawanda Town", but it is only the part of that town outside its village. */
const TONAWANDA = '3675021'

/** Every city, village and unincorporated place with homes, then the towns and townships of ten states, each largest first. */
export async function places() {
  const [households, counties, inside, townHomes] = await Promise.all([
    table('b25003', 'city', ['E001']), placeCounties(), table('b25003', 'split', ['E001']), table('b25003', 'cousub', ['E001']),
  ])
  const list = (all, homes, level) => all.flatMap((p) => {
    const n = homes.get(p.GEOID)?.[0]
    if (!n) return []
    const at = level === 'city' ? counties.get(p.GEOID) : [p.GEOID.slice(0, 5)]
    return [{ id: p.GEOID, level, ...placeName(p.NAME, p.USPS), state: p.USPS, county: at[0], counties: at, homes: n }]
  }).sort((a, b) => b.homes - a.homes)

  const cities = list((await gazetteer('place')).filter((p) => p.GEOID !== TONAWANDA), households, 'city')
  const towns = list((await gazetteer('cousubs')).filter((c) => TOWN_STATES.includes(c.USPS) && c.FUNCSTAT === 'A'), townHomes, 'cousub')
  const key = (p) => `${p.name} ${p.county}`
  const named = new Map()
  for (const c of cities) named.set(key(c), [...(named.get(key(c)) ?? []), c])
  /** Share of a city's homes that lie in this town. */
  const shared = (town, city) => (inside.get(town.id + city.id.slice(2))?.[0] ?? 0) / city.homes
  const added = towns.filter((town) => {
    for (const c of named.get(key(town)) ?? []) {
      if (shared(town, c) < 0.5) continue
      // A village as big as its town is the same place twice.
      if (c.homes >= town.homes * 0.98) return false
      // An unincorporated centre named after its town stands for the whole town, and keeps its place in the order.
      if (c.kind === 0) {
        cities[cities.indexOf(c)] = town
        return false
      }
    }
    return true
  })
  return [...cities, ...added]
}
