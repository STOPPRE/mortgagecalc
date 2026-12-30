#!/usr/bin/env node
// Reads what each town charges out of Maryland's and Michigan's own tables, into local-tax.json.
//   node scripts/data/read-local-tax.mjs
// Run it when a state publishes a new table, after changing the year and address below. It needs a Mac, because the tables
// are PDF files: pdf-words.js reads every word with its place on the page, and the place says which column a number is in.
// The text alone will not do, since it runs the columns together. The build reads only the JSON, never the PDFs.
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { root } from '../lib/engine.mjs'
import { CACHE, file, table } from './census.mjs'
import { countyNames, gazetteer, placeCounties, placeName } from './geography.mjs'

const MD = { year: '2025-26', source: 'https://dls.maryland.gov/pubs/prod/NoPblTabPDF/2026CountyMunicipalPropTaxRate.pdf' }
const MI = { year: '2025', source: 'https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/4029/Total-Rates-Reports/2025-Total-Rates.pdf' }
const fail = (message) => { throw new Error(message) }

/** The lines of a table, top to bottom. Words within 5 points of each other's height are on one line. */
async function lines(name, url) {
  await file(name, url)
  const text = execFileSync('osascript', ['-l', 'JavaScript', `${root}scripts/data/pdf-words.js`, CACHE + name], { maxBuffer: 1e8 }).toString('utf8')
  const words = text.trim().split('\n').map((l) => l.split('\t')).map(([page, x, y, word]) => ({ page: Number(page), x: Number(x), y: Number(y), word }))
  words.sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x)
  const out = []
  for (const w of words) {
    const last = out.at(-1)
    if (last && last[0].page === w.page && last[0].y - w.y < 5) last.push(w)
    else out.push([w])
  }
  return out.map((line) => {
    line.sort((a, b) => a.x - b.x)
    const between = (from, to) => line.filter((w) => w.x >= from && w.x < to).map((w) => w.word)
    return { text: (from, to) => between(from, to).join(' '), number: (from, to) => Number(between(from, to).find((w) => /^\$?\d+\.\d{4}$/.test(w))?.replace('$', '') ?? NaN) }
  })
}

const plain = (name) => name.toLowerCase().replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/^st /, 'saint ').replace(/^mt /, 'mount ').replace(/\bste\b/, 'sainte').replace(/\bhgts\b/, 'heights')
const places = (await gazetteer('place')).map((p) => ({ id: p.GEOID, state: p.USPS, ...placeName(p.NAME, p.USPS) }))
const counties = await placeCounties()
const round = (n) => Math.round(n * 10_000) / 10_000
/** [name, rate, lowest, highest]. The last two only where homes in one town pay different rates. */
const entry = (name, rate, all) => (new Set(all).size > 1 ? [name, rate, Math.min(...all), Math.max(...all)] : [name, rate])

// ---- Maryland: one row per town, grouped by county ----
const RENAMED = { 'chevy chase sec 3': 'chevy chase section three', 'chevy chase sec 5': 'chevy chase section five', 'port tobacco': 'port tobacco village' }
async function maryland() {
  const fips = new Map([...await countyNames()].filter(([id]) => id.startsWith('24')).map(([id, { name }]) => [plain(name.replace(/ County$/, '')), id]))
  const found = new Map()
  let county
  for (const line of await lines('md-town-tax-2026.pdf', MD.source)) {
    const name = plain(line.text(40, 225).replace('*', ''))
    const [own, total] = [line.number(420, 470), line.number(590, 640)]
    if (fips.has(name) && Number.isNaN(own)) county = fips.get(name)
    if (Number.isNaN(own) || Number.isNaN(total)) continue
    const town = places.filter((p) => p.state === 'MD' && p.kind && plain(p.name) === (RENAMED[name] ?? name))
    if (town.length !== 1) fail(`Maryland: ${town.length} towns are called ${name}`)
    const rows = found.get(town[0].id) ?? { name: town[0].name, byCounty: {} }
    rows.byCounty[county] = total
    found.set(town[0].id, rows)
  }
  return Object.fromEntries([...found].sort().map(([id, { name, byCounty }]) =>
    [id, entry(name, byCounty[counties.get(id)[0]] ?? fail(`${name} has no rate in its main county`), Object.values(byCounty))]))
}

// ---- Michigan: a heading for each city or township, then a row for each school district and each village in it ----
/** The words that follow a place's name in the name of its school district, which the table cuts off after 20 letters or so. */
const SCHOOL = '(COMM|PUB|AREA|SC|SD|CONS|UNION|RURAL|AGR|TWP|TOWNSHIP|$)'
function namedAfter(district, { name, kind }) {
  const [town, title] = [plain(name).toUpperCase(), plain(district).toUpperCase().replace(/^(SCH DIST )?CITY OF /, '')]
  // "FLINT CITY SCHOOL DIST" is the city's, not that of the township beside it.
  if (new RegExp(`^${town}${kind === 1 ? '( CITY)?' : ''} ${SCHOOL}`).test(`${title} `)) return true
  return /CITY OF /.test(district) && title.length > 3 && town.startsWith(title)
}
async function michigan() {
  const homes = await table('b25003', 'cousub', ['E001'])
  const townships = (await gazetteer('cousubs')).filter((c) => c.USPS === 'MI' && c.FUNCSTAT === 'A' && homes.get(c.GEOID)?.[0]).map((c) => ({ id: c.GEOID, ...placeName(c.NAME, 'MI') }))
  // "Village of Clarkston" and "De Tour Village" go without the word here and there, L'Anse is "L ANSE", and Le Roy "Leroy".
  const bare = (name) => plain(name.replace(/^village of /i, '').replace(/ village$/i, '')).replace(/ /g, '')
  const cities = places.filter((p) => p.state === 'MI' && p.kind)
  const found = new Map()
  let unit
  for (const line of await lines('mi-town-tax-2025.pdf', MI.source)) {
    const code = line.text(203, 215)
    if (/^\d{6}$/.test(code)) {
      const [, name, word] = /^(.+) (Twp|City?)$/.exec(line.text(40, 200)) ?? fail(`Michigan: no name for ${code}`)
      const county = `26${String(code.slice(0, 2) * 2 - 1).padStart(3, '0')}`
      const match = word === 'Twp' ? townships.filter((t) => t.id.startsWith(county) && [bare(name), bare(name).replace(/s$/, '')].includes(bare(t.name)))
        : [1, 3].map((kind) => cities.filter((c) => c.kind === kind && bare(c.name) === bare(name))).find((list) => list.length) ?? []
      unit = { county, place: match.length === 1 ? match[0] : fail(`Michigan: ${match.length} places are called ${name} ${word} in ${county}`) }
      continue
    }
    // With the assessments every home in the town pays, such as those for police and fire.
    const mills = line.number(610, 640)
    const district = line.text(200, 320)
    // "TR-" rows are a few homes moved from one school district to another.
    if (Number.isNaN(mills) || !district || district.startsWith('TR-')) continue
    const village = line.text(40, 200)
    const place = village ? cities.filter((c) => c.kind === 3 && bare(c.name) === bare(village)) : [unit.place]
    if (place.length !== 1) fail(`Michigan: ${place.length} villages are called ${village}`)
    const at = found.get(place[0].id) ?? { place: place[0], rows: [] }
    at.rows.push({ county: unit.county, district, mills })
    found.set(place[0].id, at)
  }
  return Object.fromEntries([...found].sort().map(([id, { place, rows }]) => {
    const home = id.length === 7 ? counties.get(id)[0] : id.slice(0, 5)
    const here = rows.some((r) => r.county === home) ? rows.filter((r) => r.county === home) : rows
    const named = here.filter((r) => namedAfter(r.district, place))
    return [id, entry(place.name, Math.max(...(named.length ? named : here).map((r) => r.mills)), rows.map((r) => r.mills))]
  }))
}

const state = ({ year, source }, unit, rule, values) => ({ year, source, unit, rule, checksum: { count: Object.keys(values).length, sum: round(Object.values(values).reduce((sum, v) => sum + v[1], 0)) }, values })
const states = {
  MD: state(MD, 'All rates together, in dollars per $100: the county\'s inside the town, the town\'s own and any special district\'s. The state adds 0.112.',
    'A town in two counties has a rate in each. The first number is for the county where most of its people live.', await maryland()),
  MI: state(MI, 'Mills on a principal residence, with the assessments that every home in the town pays.',
    'A town in several school districts has a rate for each. The first number is for the district named after the town. Where none is, it is the highest.', await michigan()),
}
const list = (values) => Object.entries(values).map(([id, v]) => `        ${JSON.stringify(id)}: ${JSON.stringify(v)}`).join(',\n')
const body = Object.entries(states).map(([code, { values, ...rest }]) =>
  `    ${JSON.stringify(code)}: {\n${Object.entries(rest).map(([k, v]) => `      ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')},\n      "values": {\n${list(values)}\n      }\n    }`)
const about = 'Property tax in each town of the two states where towns add their own to the county\'s, from the state\'s own tables. Written by read-local-tax.mjs. Keys are Census codes: 7 digits for a city, town or village, 10 for a township. Values are [name, rate, lowest, highest], the last two only where homes in one town pay different rates.'
await writeFile(`${root}scripts/data/local-tax.json`, `{\n  "about": ${JSON.stringify(about)},\n  "states": {\n${body.join(',\n')}\n  }\n}\n`)
for (const [code, { checksum }] of Object.entries(states)) console.log(code, JSON.stringify(checksum))
