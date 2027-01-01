#!/usr/bin/env node
// Rebuilds data/rates.json from the CFPB's public APOR table, and the saved home insurance index from the Bureau of Labor Statistics.
//   node scripts/data/build-rates.mjs [local copy of YieldTableFixed.txt]
// The 1986-2016 months come from FHFA's Monthly Interest Rate Survey, which ended in 2019, so
// they live in data/rates-1986-2016.json and never change.
import { readFile, writeFile } from 'node:fs/promises'
import { loadEngine } from '../lib/engine.mjs'

const URL_APOR = 'https://files.ffiec.cfpb.gov/apor/YieldTableFixed.txt'
const root = new URL('../../', import.meta.url)

const { parseAporTable, currentQuote, usDay } = await loadEngine('engine/rates.ts')

const text = process.argv[2]
  ? await readFile(process.argv[2], 'utf8')
  : await fetch(URL_APOR, { signal: AbortSignal.timeout(20_000) }).then((r) => {
      if (!r.ok) throw new Error(`CFPB answered ${r.status}`)
      return r.text()
    })

const today = usDay(Date.now())
const table = parseAporTable(text).filter((r) => r.weekOf <= today)
const latest = currentQuote(table, today)
if (!latest || table.length < 500) throw new Error(`Only ${table.length} weeks were readable; keeping the old file.`)

const months = new Map()
for (const { weekOf, byTerm } of table) {
  const key = weekOf.slice(0, 7)
  months.set(key, [...(months.get(key) ?? []), byTerm[30]])
}
const percent = (n) => Math.round(n * 10_000) / 100
const survey = JSON.parse(await readFile(new URL('data/rates-1986-2016.json', root), 'utf8'))
const recent = [...months.values()].map((v) => percent(v.reduce((a, b) => a + b, 0) / v.length))

const keys = [...months.keys()]
if (keys[0] !== '2017-01') throw new Error(`Expected the table to start in 2017-01, got ${keys[0]}`)
keys.forEach((k, i) => {
  const want = `${2017 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
  if (k !== want) throw new Error(`Missing month: expected ${want}, got ${k}`)
})

const out = {
  source: 'CFPB Average Prime Offer Rate (30-year fixed)',
  sourceUrl: URL_APOR,
  latest: { weekOf: latest.weekOf, percent: Object.fromEntries(Object.entries(latest.byTerm).map(([t, r]) => [t, percent(r)])) },
  history: {
    start: survey.start,
    /** Index of the first month that comes from the CFPB instead of FHFA's survey. */
    switchIndex: survey.percent.length,
    percent: [...survey.percent, ...recent],
  },
}
await writeFile(new URL('data/rates.json', root), JSON.stringify(out) + '\n')
const file = new URL('data/insurance-index.json', root)
const index = JSON.parse(await readFile(file, 'utf8'))
const answer = process.argv[2] ? null : await fetch(index.sourceUrl, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => null)
const newest = answer?.Results?.series?.[0]?.data?.find((d) => /^M(0[1-9]|1[0-2])$/.test(d.period))
if (Number(newest?.value) > 0) {
  index.latest = { month: `${newest.year}-${newest.period.slice(1)}`, value: Number(newest.value), retrieved: today }
  // One line per entry, as it was.
  const lines = Object.entries(index).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v, null, 1).replace(/\n\s*/g, ' ')}`)
  await writeFile(file, `{\n${lines.join(',\n')}\n}\n`)
}
console.log(`data/insurance-index.json: ${newest ? 'updated' : 'kept as it was'}, ${index.latest.month} at ${index.latest.value}`)
console.log(`data/rates.json: ${out.history.percent.length} months from ${out.history.start}, latest week ${latest.weekOf}, 30-year ${out.latest.percent[30]}%`)
