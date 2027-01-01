#!/usr/bin/env node
// Builds data/places/*.json: what a location changes about a home purchase.
//   node scripts/data/build-places.mjs
// Sources are public files that need no key; they are cached in data/.cache. For a new Census
// release, change FIVE_YEAR or ONE_YEAR in census.mjs and run again. Everything else follows.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { geoAlbersUsa, geoMercator } from 'd3-geo'
import { loadEngine, root } from '../lib/engine.mjs'
import { CACHE, file, FIVE_YEAR, LATEST, ONE_YEAR, table } from './census.mjs'
import { countyNames, places, tracts, zipCounties, zipHomes, zipTracts } from './geography.mjs'
import { insuranceLevels } from './insurance.mjs'

const { valueAtShare } = await loadEngine('engine/homes.ts')
const json = async (path) => JSON.parse(await readFile(root + path, 'utf8'))
const [official, local, limits] = await Promise.all(['official-tax', 'local-tax', 'loan-limits'].map((name) => json(`scripts/data/${name}.json`)))
const fail = (message) => { throw new Error(message) }
// The premiums below are the survey's, and the index moves them from that year to today.
const indexFrom = (await json('data/insurance-index.json')).base.period
if (indexFrom !== `${ONE_YEAR} average`) fail(`The premiums are from ${ONE_YEAR}, but data/insurance-index.json starts from "${indexFrom}". Put that year's average in first`)

// ---- Census tables ----
const levels = ['us', 'state', 'county']
const each = async (list, load) => Object.fromEntries(await Promise.all(list.map(async (level) => [level, await load(level)])))
const E = (n) => `E${String(n).padStart(3, '0')}`
const everyLevel = [...levels, 'zip', 'city', 'cousub']
const tax = await each(everyLevel, (level) => table('b25103', level, ['E001', 'M001']))
const value = await each([...everyLevel, 'tract'], (level) => table('b25077', level, ['E001', 'M001']))
const taxTotal = await each(everyLevel, (level) => table('b25090', level, ['E001', 'M001']))
const valueTotal = await each(everyLevel, (level) => table('b25082', level, ['E001', 'M001']))
const taxBins = await each(levels, (level) => table('b25102', level, [E(1), E(8), E(15)]))
const bins = await each(levels, (level) => table('b25075', level, Array.from({ length: 26 }, (_, i) => E(i + 2))))
const dues = await each(levels, (level) => table('b25143', level, ['E001'], LATEST))
const recentValue = await each(levels, (level) => table('b25077', level, ['E001'], LATEST))
const insurance = await insuranceLevels()
const names = await countyNames()

// ---- Property tax ----
/** Codes the survey uses instead of a number it can't publish: more than $10,000, less than $200, less than $10,000 and more than $2,000,000. */
const [TOP_TAX, BOTTOM_TAX, BOTTOM_VALUE, TOP_VALUE] = [10_001, 199, 9_999, 2_000_001]
const isMedianUsable = (t, v) => t !== null && v !== null && t !== TOP_TAX && t !== BOTTOM_TAX && v !== BOTTOM_VALUE && v !== TOP_VALUE
const pct = (n) => Math.round(n * 10_000) / 10_000

const newBuyer = Object.fromEntries(Object.entries(official.newBuyer).map(([state, t]) => [state, t.values]))
/** Turns a state's official table entry into [percent, exempt] layers. */
const LAYERS = {
  CA: (rate) => [[rate, 7_000]],
  FL: ([school, other]) => [[school / 10, 25_000], [other / 10, 50_000]],
  MI: (mills) => [[mills / 20, 0]],
  OK: ([assessed, mills]) => [[(assessed * mills) / 1000, 100_000 / assessed]],
  NM: (mills) => [[mills / 30, 0]],
  AR: (mills) => [[mills / 50, 675 / (mills / 5000)]],
  MD: (rate) => [[0.94 * (rate + 0.112), 0]],
}
const layers = (state, entry) => LAYERS[state](entry).map(([rate, exempt]) => [pct(rate), Math.round(exempt)])
/**
 * Florida, for people who already lived there at the end of 2026: $250,000 off everything but school taxes (CS/HJR 1F,
 * approved on November 3, 2026). A home bought in 2027 first gets it in 2028, when it reaches that amount.
 */
const resident = (state, entry) => (state === 'FL' ? layers('FL', entry).map(([rate, exempt]) => [rate, exempt === 50_000 ? 250_000 : exempt]) : null)

/** The rate where a buyer pays what owners pay, less any credit in dollars the state has added since the survey. */
const ownerLayers = (state, rate) => {
  const credit = official.credits[state]?.value ?? 0
  return [[pct(rate), credit && rate ? Math.round((100 * credit) / pct(rate)) : 0]]
}

// ---- What a town adds to its county's tax ----
for (const [state, { values, checksum }] of Object.entries(local.states)) {
  const rates = Object.values(values).map((r) => r[1])
  if (rates.length !== checksum.count || Math.abs(rates.reduce((a, b) => a + b, 0) - checksum.sum) > 0.001) fail(`The town taxes of ${state} are not the ones that were read`)
}
/** ['', percent], and the lowest and highest percent where homes in one town pay rates more than 5% apart. A place that borrows them says from which town. */
function townTax(state, id, borrowed = false) {
  const found = local.states[state]?.values[id]
  if (!found) return null
  const [name, rate, low = rate, high = rate] = [found[0], ...found.slice(1).map((r) => layers(state, r)[0][0])]
  return [borrowed ? name + (id.length === 10 ? ' Township' : '') : '', rate, ...(high - low > rate * 0.05 ? [low, high] : [])]
}

/** The share of owners who say they pay no property tax. */
function untaxedShare(id, level) {
  const [total, noTax1, noTax2] = taxBins[level].get(id) ?? [0, 0, 0]
  return total ? ((noTax1 ?? 0) + (noTax2 ?? 0)) / total : 0
}

/** What a typical current owner pays, percent of value, and how we know. */
function ownerTax(id, level) {
  const [t, v] = [tax[level].get(id)?.[0] ?? null, value[level].get(id)?.[0] ?? null]
  if (official.owners.values[id]) return { rate: official.owners.values[id], basis: 'official' }
  if (official.owners.lowConfidence[id]) return { rate: official.owners.lowConfidence[id], basis: 'rough' }
  const untaxed = untaxedShare(id, level)
  const [sumTax, sumValue] = [taxTotal[level].get(id)?.[0] ?? null, valueTotal[level].get(id)?.[0] ?? null]
  const overall = sumTax !== null && sumValue ? (100 * sumTax) / sumValue : null
  // The median tax leaves out owners who pay nothing, so it misleads where many don't.
  if (isMedianUsable(t, v) && untaxed <= 0.3) return { rate: (100 * t) / v, basis: 'survey', untaxed }
  // Tribal land and much of rural Alaska: nearly nobody is billed, and sometimes there is no total either.
  if (untaxed > 0.9 || overall === 0 || (overall === null && untaxed > 0.5)) return { rate: overall ?? 0, basis: 'untaxed', untaxed }
  if (overall !== null) return { rate: overall, basis: 'overall', untaxed }
  return null
}

const stateIds = new Map([...names].map(([id, { state }]) => [state, id.slice(0, 2)]))
const STATE_NAMES = new Map((await readStates()).map((s) => [s.STUSPS, s.NAME]))
const homesOf = (level, id) => bins[level].get(id)?.reduce((a, b) => a + (b ?? 0), 0) ?? 0

// ---- Counties ----
const columns = ['id', 'name', 'state', 'medianValue', 'valueIndex', 'ownerTaxPercent', 'taxBasis', 'tax', 'premium', 'premiumValue', 'conforming', 'fha', 'dues', 'values', 'residentTax']
const special = (state) => state === 'AK' || state === 'HI'
const conformingStandard = (state) => (special(state) ? limits.conforming.alaskaHawaii : limits.conforming.standard)
const indexOf = (level, id) => {
  const [now, then] = [recentValue[level].get(id)?.[0], value[level].get(id)?.[0]]
  return now && then && then !== 2_000_001 && now !== 2_000_001 ? now / then : null
}

const counties = []
for (const [id, { name, state }] of [...names].sort()) {
  if (!homesOf('county', id)) continue // Kalawao, Hawaii has no owner-occupied homes.
  const st = id.slice(0, 2)
  let owner = ownerTax(id, 'county')
  if (!owner) owner = { ...ownerTax(st, 'state'), basis: 'state' }
  const table = newBuyer[state]
  if (table && !table[id]) fail(`${name}, ${state} is missing from the official tax table`)
  const [premium, premiumValue] = insurance.counties.get(id) ?? insurance.states.get(st) ?? insurance.nation
  counties.push([
    id, name, state, value.county.get(id)?.[0] ?? null,
    Math.round((indexOf('county', id) ?? indexOf('state', st) ?? 1) * 1000) / 1000,
    pct(owner.rate), table ? 'reset' : owner.basis, table ? layers(state, table[id]) : ownerLayers(state, owner.rate),
    premium, premiumValue,
    limits.conforming.counties[id] ?? conformingStandard(state), limits.fha.counties[id] ?? limits.fha.standard,
    dues.county.get(id)?.[0] ?? null, bins.county.get(id).map((n) => n ?? 0),
    ...(state === 'FL' ? [resident(state, table[id])] : []),
  ])
}
if (counties.length !== 3_221) fail(`Expected 3,221 counties with homes, got ${counties.length}`)

// ---- States and the country ----
/** States with official county tables get the average county, weighted by homes. */
function stateLayers(state, column = 'tax') {
  const at = columns.indexOf(column)
  const mine = counties.filter((c) => c[2] === state)
  const weight = mine.map((c) => c[13].reduce((a, b) => a + b, 0))
  const total = weight.reduce((a, b) => a + b, 0)
  return mine[0][at].map((_, i) => {
    const average = (part) => mine.reduce((sum, c, j) => sum + c[at][i][part] * weight[j], 0) / total
    return [pct(average(0)), Math.round(average(1))]
  })
}
const wide = (id, level, name, state) => {
  const owner = ownerTax(id, level)
  // Limits differ by county, so a whole state gets the lowest that holds everywhere in it.
  const mine = counties.filter((c) => level === 'us' || c[2] === state)
  const lowest = (column) => Math.min(...mine.map((c) => c[columns.indexOf(column)]))
  const [premium, premiumValue] = level === 'us' ? insurance.nation : insurance.states.get(id) ?? insurance.nation
  return [
    level === 'us' ? 'US' : state, name, state, value[level].get(id)?.[0] ?? null, Math.round((indexOf(level, id) ?? 1) * 1000) / 1000,
    pct(owner.rate), newBuyer[state] ? 'reset' : owner.basis, newBuyer[state] ? stateLayers(state) : ownerLayers(state, owner.rate),
    premium, premiumValue, lowest('conforming'), lowest('fha'), dues[level].get(id)?.[0] ?? null, bins[level].get(id).map((n) => n ?? 0),
    ...(state === 'FL' ? [stateLayers(state, 'residentTax')] : []),
  ]
}
const states = [...stateIds].sort().map(([state, id]) => wide(id, 'state', STATE_NAMES.get(state) ?? fail(`No name for ${state}`), state))
const nation = wide('', 'us', 'United States', null)

// ---- What cities and ZIP codes have of their own ----
const known = new Map(counties.map((c) => [c[0], c]))
/** Margins of error are at 90%, so divide by 1.645. */
const error = (estimate, margin) => (estimate && margin !== null ? margin / 1.645 / estimate : Infinity)
/** Past 20% a place says less about itself than its county does. */
const isReliable = (...errors) => Math.hypot(...errors) <= 0.2
/** [middle home value, percent its owners pay]. null is a figure the place has to borrow from its county. */
function own(level, id, county) {
  const [t, tm] = tax[level].get(id) ?? [null, null]
  const [v, vm] = value[level].get(id) ?? [null, null]
  const median = v === TOP_VALUE || (v !== BOTTOM_VALUE && isReliable(error(v, vm))) ? v : null
  const basis = known.get(county)[6]
  if (!['survey', 'official', 'reset', 'rough'].includes(basis)) return [median, null]
  if (isMedianUsable(t, v) && isReliable(error(t, tm), error(v, vm))) return [median, pct((100 * t) / v)]
  // The typical bill or home is past what the survey counts. All taxes over all home values comes closer than the county's rate then:
  // 5% off the rates New Jersey publishes for such towns, not 13%, and in Connecticut 10%, not 45%. But it reads low where many
  // owners get no bill of their own, as in the co-ops of New York City and Westchester. Elsewhere those are under 8%.
  const [[sum, sumMargin], [all, allMargin]] = [taxTotal[level].get(id) ?? [null, null], valueTotal[level].get(id) ?? [null, null]]
  const pastTheTop = t === TOP_TAX || v === TOP_VALUE
  if (pastTheTop && untaxedShare(county, 'county') < 0.08 && isReliable(error(sum, sumMargin), error(all, allMargin))) return [median, pct((100 * sum) / all)]
  // A bill over $10,000 on a home whose value is known still gives a least rate.
  return [median, t === TOP_TAX && median !== null && median !== TOP_VALUE && basis !== 'reset' ? TOP_TAX : null]
}

const limitsOf = (county) => known.get(county).slice(columns.indexOf('conforming'), columns.indexOf('fha') + 1).join()
/**
 * The other counties to warn about: `homes` in each county a place reaches into. All with 2% or more where a home is
 * likely enough to be in one of them, and else only those where loans may be larger or smaller.
 */
function nearby(county, homes) {
  const total = homes.reduce((sum, [, n]) => sum + n, 0)
  const share = (homes.find(([id]) => id === county)?.[1] ?? 0) / total
  return homes.filter(([id, n]) => id !== county && known.has(id) && n / total >= 0.02 && (share < 0.8 || limitsOf(id) !== limitsOf(county)))
    .sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

// ---- Cities, villages, towns and townships ----
const BOROUGHS = { 36061: 'Manhattan', 36047: 'Brooklyn', 36081: 'Queens', 36005: 'Bronx', 36085: 'Staten Island' }
const NEW_YORK = '3651000'
/** What geography.mjs numbers a village. */
const VILLAGE = 3
const NEARLY_ALL = 0.8
const occupied = await table('b25003', 'county', ['E001'])
const everywhere = (await places()).filter((p) => known.has(p.county) && p.id !== NEW_YORK)
/** The town or township that holds nearly all of an unincorporated place in Michigan, and the homes a place has in each town with a tax on buyers. */
const [townshipOf, buyersTaxed] = [new Map(), new Map()]
const placeById = new Map(everywhere.map((p) => [p.id, p]))
const taxingBuyers = new Set((await json('data/closing-taxes-towns.json')).towns.map((t) => t.id))
for (const [id, [n]] of await table('b25003', 'split', ['E001'])) {
  const [township, place] = [id.slice(0, 10), placeById.get(id.slice(0, 2) + id.slice(10))]
  if (place?.state === 'MI' && place.kind === 0 && n >= place.homes * NEARLY_ALL) townshipOf.set(place.id, township)
  if (place && n && taxingBuyers.has(township)) buyersTaxed.set(place.id, [...(buyersTaxed.get(place.id) ?? []), [township, n]])
}
/** The towns that tax buyers where these homes are: first the one that holds most of them, or '', then any with 2% or more. */
function closing(held, total) {
  const real = held.filter(([, n]) => n / total >= 0.02).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, most: n / total > 0.5 }))
  return real.length ? [...(real[0].most ? [] : ['']), ...real.map((t) => t.id)] : []
}
/** What a buyer pays in a place where towns add to the county's tax: its own, or its township's. */
function townTaxOf(p) {
  if (p.kind) return townTax(p.state, p.id)
  // Outside every town nothing is added, and Maryland's county rates are for exactly those homes.
  if (p.state === 'MD') return ['', known.get(p.county)[7][0][0]]
  return townshipOf.has(p.id) ? townTax('MI', townshipOf.get(p.id), true) : null
}
const homesIn = new Map()
for (const [id, [n]] of await table('b25003', 'part', ['E001'])) if (n) homesIn.set(id.slice(0, 7), [...(homesIn.get(id.slice(0, 7)) ?? []), [id.slice(0, 2) + id.slice(7), n]])
/** What stands at the end of a row is left out where there is nothing to say. */
const trimmed = (row) => row.slice(0, row.findLastIndex((v) => v !== null && v?.length !== 0) + 1)
/** Rows that stop after the kind are whole counties by themselves, so the county's figures are their own. */
const cities = Object.entries(BOROUGHS).map(([id, name]) => [name, id, occupied.get(id)[0], 0])
for (const p of everywhere) {
  // Carson City, Nevada is one place, not a county and a city.
  if (p.name === names.get(p.county).name) continue
  const row = [p.name, p.county, p.homes, p.kind]
  const town = townTaxOf(p)
  const [median, rate] = own(p.level, p.id, p.county)
  if (p.homes === occupied.get(p.county)[0]) cities.push(row)
  else {
    const others = p.level === 'city' ? nearby(p.county, homesIn.get(p.id) ?? []) : []
    const figures = trimmed([median, rate, town, others, taxingBuyers.has(p.id) ? [p.id] : closing(buyersTaxed.get(p.id) ?? [], p.homes)])
    // A row that stops earlier would be a whole county.
    cities.push([...row, ...(figures.length ? figures : [null])])
  }
}

// ---- Links ----
/** Ids in links go by the order of this list, so a place keeps the spot it had. New ones follow, the largest first. */
const spot = ([name, county, , kind]) => `${name}, ${names.get(county)?.name ?? county}, ${kind}`
const waiting = new Map()
for (const row of cities) waiting.set(spot(row), [...(waiting.get(spot(row)) ?? []), row])
const [kept, gone] = [[], []]
for (const old of await json('data/places/cities.json')) {
  const row = waiting.get(spot(old))?.shift()
  if (row) kept.push(row)
  else gone.push(spot(old))
}
const added = cities.filter((row) => waiting.get(spot(row)).includes(row))
if (gone.length) console.log(`${gone.length} places are gone, so links to them stop working or open another place of that name. Where one only moved, add it to MOVED in server/place-names.ts:\n${gone.join('\n')}`)
if (added.length) console.log(`${added.length} places are new`)

// ---- ZIP codes ----
const T = await tracts()
const homesByZip = await zipHomes()
const taxedApart = new Map(Object.entries(local.states).flatMap(([state, { values }]) => Object.keys(values).map((id) => [id, state])))
const found = new Set(Object.values(homesByZip.towns).flatMap((held) => held.map(([id]) => id)))
const missing = [...taxingBuyers, ...taxedApart.keys()].filter((id) => !found.has(id))
if (missing.length) fail(`zip-homes.json knows no homes in ${missing.join(', ')}. Run scripts/data/zip-homes.py again`)
/** The town whose property tax nearly every home in a ZIP code pays. A village's homes pay their own, not only their township's. */
function taxOf(held, total) {
  const inVillages = held.reduce((sum, [id, n]) => sum + (taxedApart.get(id) === 'MI' && placeById.get(id)?.kind === VILLAGE ? n : 0), 0)
  const [id, n] = held.map(([id, n]) => [id, id.length === 10 ? n - inVillages : n]).sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return n && n >= total * NEARLY_ALL ? townTax(taxedApart.get(id), id, true) : null
}
const zips = {}
for (const [zip, { county, homes, share, others }] of [...zipCounties(await zipTracts(T), homesByZip)].sort()) {
  if (!known.has(county)) continue
  const [median, rate] = own('zip', zip, county)
  const held = homesByZip.towns[zip] ?? []
  const ofItsOwn = [
    share < 0.8 ? others.filter((o) => known.has(o)) : [], taxOf(held.filter(([id]) => taxedApart.has(id)), homes),
    closing(held.filter(([id]) => taxingBuyers.has(id)), homes),
  ]
  zips[zip] = [county, Math.round(share * 100), rate, median, ...trimmed(ofItsOwn)]
}

// ---- Night map ----
const WIDTH = 975
const HEIGHT = 610
const HOMES_PER_LIGHT = 10_000
const main = geoAlbersUsa().scale(1300).translate([WIDTH / 2, HEIGHT / 2])
// Puerto Rico sits outside that projection, so it gets its own corner at the same scale.
const caribbean = geoMercator().center([-66.4, 18.2]).scale(1300).translate([WIDTH - 88, HEIGHT - 52])
const project = (point, id) => (id.startsWith('72') ? caribbean(point) : main(point))

let seed = 20261227
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let z = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z
  return ((z ^ (z >>> 14)) >>> 0) / 4294967296
}
const tractsIn = new Map()
for (const [id, [, owned]] of T.homes) {
  if (!owned || !T.centers.has(id)) continue
  const county = id.slice(0, 5)
  tractsIn.set(county, [...(tractsIn.get(county) ?? []), { owned, at: T.centers.get(id), value: value.tract.get(id)?.[0] ?? null }])
}
const lights = { x: [], y: [], value: [] }
const mapCounties = []
for (const c of counties) {
  const [id, name, state, median, index] = c
  const homes = c[13].reduce((a, b) => a + b, 0)
  const share = homes / HOMES_PER_LIGHT
  const count = Math.floor(share) + (random() < share % 1 ? 1 : 0)
  const spots = (tractsIn.get(id) ?? []).sort((a, b) => (a.value ?? median) - (b.value ?? median))
  if (!count || !spots.length) continue
  const total = spots.reduce((sum, s) => sum + s.owned, 0)
  // Walk the county from its cheapest neighbourhood to its dearest, dropping a light every 10,000 homes.
  let at = 0
  let passed = 0
  for (let k = 0; k < count; k++) {
    const quantile = (k + random()) / count
    while (at < spots.length - 1 && passed + spots[at].owned < quantile * total) passed += spots[at++].owned
    const point = project(spots[at].at, id) ?? fail(`${name}, ${state} is off the map`)
    lights.x.push(Math.round(point[0] * 10))
    lights.y.push(Math.round(point[1] * 10))
    lights.value.push(Math.round(valueAtShare(c[13], quantile, index) / 1000))
  }
  mapCounties.push([id, name, state, c[7], c[8], c[9], c[10], c[11], count, ...(c[14] ? [c[14]] : [])])
}

async function readStates() {
  await file('cb_2024_us_state_20m.zip', 'https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_20m.zip')
  const dbf = execFileSync('unzip', ['-p', `${CACHE}cb_2024_us_state_20m.zip`, '*.dbf'])
  const [count, headerSize, rowSize] = [dbf.readUInt32LE(4), dbf.readUInt16LE(8), dbf.readUInt16LE(10)]
  const fields = []
  for (let p = 32, offset = 1; dbf[p] !== 0x0d; p += 32) {
    const length = dbf[p + 16]
    fields.push({ name: dbf.toString('latin1', p, p + 11).replace(/\0.*/, ''), offset, length })
    offset += length
  }
  return Array.from({ length: count }, (_, i) =>
    Object.fromEntries(fields.map((f) => [f.name, dbf.toString('utf8', headerSize + i * rowSize + f.offset, headerSize + i * rowSize + f.offset + f.length).trim()])))
}

/** State outlines as one SVG path. Points closer than 0.6px to the last one add nothing at this size. */
async function outline() {
  const info = await readStates()
  const shp = execFileSync('unzip', ['-p', `${CACHE}cb_2024_us_state_20m.zip`, '*.shp'], { maxBuffer: 1e8 })
  const rings = []
  for (let p = 100, i = 0; p < shp.length; i++) {
    const size = shp.readInt32BE(p + 4) * 2
    const body = p + 8
    const [parts, points] = [shp.readInt32LE(body + 36), shp.readInt32LE(body + 40)]
    const starts = Array.from({ length: parts }, (_, k) => shp.readInt32LE(body + 44 + 4 * k)).concat(points)
    const base = body + 44 + 4 * parts
    for (let k = 0; k < parts; k++) {
      const ring = []
      for (let j = starts[k]; j < starts[k + 1]; j++) {
        const xy = project([shp.readDoubleLE(base + 16 * j), shp.readDoubleLE(base + 16 * j + 8)], info[i].GEOID)
        if (!xy) continue
        const last = ring.at(-1)
        if (!last || Math.hypot(xy[0] - last[0], xy[1] - last[1]) >= 0.6) ring.push(xy)
      }
      if (ring.length >= 4) rings.push(ring)
    }
    p = body + size
  }
  const n = (v) => Number(v.toFixed(1))
  return rings.map((ring) => {
    let [px, py] = [n(ring[0][0]), n(ring[0][1])]
    let d = `M${px},${py}l`
    d += ring.slice(1).map(([x, y]) => {
      const step = [n(n(x) - px), n(n(y) - py)]
      ;[px, py] = [n(x), n(y)]
      return step.join(',')
    }).join(' ')
    return d + 'z'
  }).join('')
}

// ---- Write ----
const about = {
  built: 'node scripts/data/build-places.mjs',
  vintage: { survey: `${FIVE_YEAR - 4}-${FIVE_YEAR}`, insurance: ONE_YEAR, limits: limits.year },
  sources: {
    survey: 'U.S. Census Bureau, American Community Survey tables B25003, B25075, B25077, B25082, B25090, B25102, B25103, B25141, B25143. Rates are our own calculation from those tables.',
    tax: { ...Object.fromEntries(Object.entries({ ...official.newBuyer, ...official.credits }).map(([k, v]) => [k, v.source])), ...official.owners.sources },
    official: official.owners.names,
    conforming: limits.conforming.source, fha: limits.fha.source,
  },
}
await mkdir(`${root}data/places`, { recursive: true })
const line = (list) => list.map((r) => JSON.stringify(r)).join(',\n')
const save = async (name, text) => {
  JSON.parse(text)
  await writeFile(`${root}data/places/${name}.json`, text + '\n')
  console.log(`${name}.json`.padEnd(18), `${(text.length / 1024).toFixed(0)} KB`, createHash('sha256').update(text).digest('hex').slice(0, 12))
}
await save('counties', `{"about":${JSON.stringify(about)},\n"columns":${JSON.stringify(columns)},\n"nation":${JSON.stringify(nation)},\n"states":[\n${line(states)}\n],\n"counties":[\n${line(counties)}\n]}`)
await save('zips', `{\n${Object.entries(zips).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(',\n')}\n}`)
await save('cities', `[\n${line([...kept, ...added])}\n]`)
await save('night-map', JSON.stringify({ width: WIDTH, height: HEIGHT, homesPerLight: HOMES_PER_LIGHT, land: await outline(), counties: mapCounties, ...lights }))
const count = (list, test) => list.filter(test).length
const zipList = Object.values(zips)
console.log(`${counties.length} counties, ${lights.x.length} lights in ${mapCounties.length} counties`)
console.log(`${zipList.length} ZIPs: ${count(zipList, (z) => z[3] !== null)} with their own value, ${count(zipList, (z) => z[2] !== null)} with their own rate, ${count(zipList, (z) => z[5])} with a town's, ${count(zipList, (z) => z[6]?.[0])} where a town taxes buyers`)
console.log(`${cities.length} cities and towns: ${count(cities, (c) => c[4])} with their own value, ${count(cities, (c) => c[5])} with their own rate, ${count(cities, (c) => c[6])} with a town's, ${count(cities, (c) => c[7]?.length)} that may be in another county, ${count(cities, (c) => c[8]?.[0])} that tax buyers, ${count(cities, (c) => c.length === 4)} whole counties`)
const tally = {}
for (const c of counties) tally[c[6]] = (tally[c[6]] ?? 0) + 1
console.log('tax basis:', JSON.stringify(tally))
