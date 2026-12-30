// Reads rows from the Census Bureau's table-based Summary Files, without an API key.
// Whole files run to 90 MB, but they are sorted by GEO_ID, so each block of rows is found with a
// few small range requests. Everything downloaded is kept in data/.cache.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { root } from '../lib/engine.mjs'

export const CACHE = `${root}data/.cache/`
/** The newest releases. The five-year survey covers every place, the one-year survey only the larger ones. */
export const FIVE_YEAR = 2024
export const ONE_YEAR = 2025
/** Asks for the one-year survey. */
export const LATEST = { year: ONE_YEAR, span: 1 }
const SF = 'https://www2.census.gov/programs-surveys/acs/summary_file'
export const tableUrl = (table, year, span) =>
  `${SF}/${year}/table-based-SF/data/${span}YRData/acsdt${span}y${year}-${table}.dat`

/**
 * Rows for one kind of place. These are Census summary-level prefixes. A `cousub` is a township, or a town in New York and
 * New England. `part` splits each city by county, and `split` splits each cousub by city.
 */
export const LEVEL = {
  us: '0100000US', state: '0400000US', county: '0500000US', tract: '1400000US', zip: '860Z200US',
  city: '1600000US', part: '1550000US', cousub: '0600000US', split: '0700000US',
}

async function slice(url, from, to) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }))
    // 206 = just those bytes. 200 = the server ignored the range and sent the whole file, which it does for small ones.
    if (r.ok) return { bytes: Buffer.from(await r.arrayBuffer()), size: r.status === 206 ? Number(r.headers.get('content-range').split('/')[1]) : null }
    if (r.status === 404 || r.status === 401 || attempt === 3) throw new Error(`${url}: ${r.status}`)
    await new Promise((done) => setTimeout(done, 800 * 2 ** attempt))
  }
}

const keyOf = (line) => line.slice(0, line.indexOf('|'))

/** Byte offset of the first row whose GEO_ID is at or after `target`. Rows begin at `start`, after the header. */
async function firstAtOrAfter(url, size, start, target) {
  let lo = start
  let hi = size
  while (hi - lo > 3_000) {
    const mid = Math.floor((lo + hi) / 2)
    const { bytes: chunk } = await slice(url, mid, Math.min(size - 1, mid + 6_000))
    const next = chunk.indexOf(10) + 1
    if (!next || next >= chunk.length || keyOf(chunk.toString('utf8', next)) >= target) hi = mid
    else lo = mid + next
  }
  const { bytes: chunk } = await slice(url, lo, Math.min(size - 1, lo + 12_000))
  let at = 0
  // `lo` always sits at the start of a row.
  while (at < chunk.length) {
    const end = chunk.indexOf(10, at)
    if (end === -1 || keyOf(chunk.toString('utf8', at, end)) >= target) break
    at = end + 1
  }
  return lo + at
}

/** One block of rows as text, header first. */
export async function block(table, level, { year = FIVE_YEAR, span = 5 } = {}) {
  const file = `${CACHE}${table}.${year}.${span}y.${level}.dat`
  if (existsSync(file)) return readFile(file, 'utf8')
  const url = tableUrl(table, year, span)
  const prefix = LEVEL[level]
  const { bytes, size } = await slice(url, 0, 8_000)
  const header = bytes.toString('utf8', 0, bytes.indexOf(10) + 1)
  let text
  if (size === null) {
    text = header + bytes.toString('utf8').split('\n').filter((line) => line.startsWith(prefix)).map((line) => line + '\n').join('')
  } else {
    // '~' sorts after every character used in a GEO_ID.
    const rows = Buffer.byteLength(header)
    const [from, to] = await Promise.all([prefix, prefix + '~'].map((target) => firstAtOrAfter(url, size, rows, target)))
    text = header + (await slice(url, from, to - 1)).bytes.toString('utf8')
  }
  await mkdir(CACHE, { recursive: true })
  await writeFile(file, text)
  return text
}

/** A block as a Map from place code to an object of numbers. Blank and negative codes become null. */
export async function table(name, level, columns, options) {
  const lines = (await block(name, level, options)).replace(/^\uFEFF/, '').split('\n')
  const header = lines[0].trim().split('|')
  const at = columns.map((c) => {
    const i = header.indexOf(`${name.toUpperCase()}_${c}`)
    if (i === -1) throw new Error(`${name} has no column ${c}`)
    return i
  })
  const out = new Map()
  for (const line of lines.slice(1)) {
    if (!line.startsWith(LEVEL[level])) continue
    const cells = line.trimEnd().split('|')
    out.set(cells[0].slice(9), at.map((i) => (cells[i] === '' || Number(cells[i]) < 0 ? null : Number(cells[i]))))
  }
  if (!out.size) throw new Error(`${name} has no ${level} rows`)
  return out
}

/** Any other file, cached whole. */
export async function file(name, url) {
  const path = CACHE + name
  if (!existsSync(path)) {
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) })
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    await mkdir(CACHE, { recursive: true })
    await writeFile(path, Buffer.from(await r.arrayBuffer()))
  }
  return readFile(path)
}
