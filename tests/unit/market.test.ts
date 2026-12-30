import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INSURANCE_INDEX } from '@/engine/locations'
import { createMarket, INSURANCE_URL, RATES_URL, SAVED_QUOTE } from '@/server/market'

const HOUR = 3_600_000
const row = (date: string, thirty: number) => {
  const cells = Array(51).fill('7.000')
  cells[0] = date
  cells[30] = thirty.toFixed(3)
  return cells.join('|')
}
const TABLE = [row('12/14/2026', 7.1), row('12/21/2026', 7.2), row('12/28/2026', 7.35)].join('\n')
const bls = (value: string, period = 'M11') => JSON.stringify({ Results: { series: [{ data: [{ year: '2026', period: 'M13', value: '999' }, { year: '2026', period, value }, ...(period === 'M13' ? [] : [{ year: '2026', period: 'M10', value: '270.100' }])] }] } })

function setup(start = '2026-12-27T15:00:00Z') {
  const state = { now: Date.parse(start), rates: TABLE as string | Error, index: bls('281.200') as string | Error, calls: [] as string[], kept: [] as (string | undefined)[] }
  const market = createMarket({
    now: () => state.now,
    fetch: async (url, init) => {
      state.calls.push(url)
      state.kept.push(init.cache)
      const body = url === RATES_URL ? state.rates : state.index
      if (body instanceof Error) throw body
      return new Response(body)
    },
  })
  return { state, market }
}

describe('market data', () => {
  let logged: ReturnType<typeof vi.spyOn>
  beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => logged.mockRestore())

  it('reads the week in force, and moves to the next one on its Monday without asking again', async () => {
    const { state, market } = setup('2026-12-27T23:00:00Z')
    expect(await market()).toMatchObject({ weekOf: '2026-12-21', byTerm: { 30: 0.072 }, ageDays: 6, stale: false, insuranceIndex: 281.2, insuranceIndexFrom: { month: '2026-11', retrieved: '2026-12-27' } })
    // Monday in London, and still Sunday evening in New York.
    state.now = Date.parse('2026-12-28T04:59:00Z')
    expect(await market()).toMatchObject({ weekOf: '2026-12-21', byTerm: { 30: 0.072 }, ageDays: 6 })
    state.now = Date.parse('2026-12-28T05:01:00Z')
    expect(await market()).toMatchObject({ weekOf: '2026-12-28', byTerm: { 30: 0.0735 }, ageDays: 0 })
    expect(state.calls.filter((u) => u === RATES_URL)).toHaveLength(1)
  })
  it('asks once for many visitors, then again after 12 hours', async () => {
    const { state, market } = setup()
    await Promise.all([market(), market(), market()])
    expect(state.calls).toHaveLength(2)
    state.now += 13 * HOUR
    await market()
    expect(state.calls.filter((u) => u === RATES_URL)).toHaveLength(2)
    expect(state.calls.filter((u) => u === INSURANCE_URL)).toHaveLength(1)
  })
  it('takes no answer that Next kept from an earlier build', async () => {
    const { state, market } = setup()
    await market()
    expect(state.kept).toEqual(['no-store', 'no-store'])
  })
  it('falls back to the copy that ships with the app', async () => {
    const { state, market } = setup()
    state.rates = new Error('offline')
    state.index = new Error('offline')
    expect(await market()).toMatchObject({ weekOf: SAVED_QUOTE.weekOf, byTerm: SAVED_QUOTE.byTerm, insuranceIndex: INSURANCE_INDEX.latest.value, insuranceIndexFrom: { month: INSURANCE_INDEX.latest.month, retrieved: INSURANCE_INDEX.latest.retrieved } })
    expect(logged).toHaveBeenCalled()
  })
  it('keeps the last good copy when the feed breaks later, waits a little, then recovers', async () => {
    const { state, market } = setup()
    await market()
    state.rates = '<html>Service unavailable</html>'
    state.now += 24 * HOUR
    expect(await market()).toMatchObject({ weekOf: '2026-12-28', byTerm: { 30: 0.0735 } })
    const calls = state.calls.length
    await market()
    expect(state.calls).toHaveLength(calls)
    state.rates = [TABLE, row('01/04/2027', 7.4)].join('\n')
    state.now = Date.parse('2027-01-05T00:00:00Z')
    expect((await market()).byTerm[30]).toBe(0.074)
  })
  it('says so when the rate is old', async () => {
    const { state, market } = setup('2027-02-01T12:00:00Z')
    state.rates = new Error('offline')
    expect(await market()).toMatchObject({ weekOf: '2026-12-21', ageDays: 42, stale: true })
  })
  it('asks a feed that has run out of daily calls again only the next day', async () => {
    const { state, market } = setup()
    // What the Bureau of Labor Statistics really answers then, with status 200.
    state.index = JSON.stringify({ status: 'REQUEST_NOT_PROCESSED', message: ['the daily threshold for total number of requests has been reached.'], Results: {} })
    expect((await market()).insuranceIndex).toBe(INSURANCE_INDEX.latest.value)
    const asked = () => state.calls.filter((u) => u === INSURANCE_URL).length
    state.now += 23 * HOUR
    await market()
    expect(asked()).toBe(1)
    state.now += 2 * HOUR
    state.index = bls('283.900')
    expect((await market()).insuranceIndex).toBe(283.9)
  })
  it('refuses impossible values', async () => {
    for (const bad of [bls('0'), bls('-'), bls('5000'), bls('281', 'M13'), '{}', 'not json']) {
      const { state, market } = setup()
      state.index = bad
      expect((await market()).insuranceIndex, bad).toBe(INSURANCE_INDEX.latest.value)
    }
    const { state, market } = setup()
    state.rates = row('12/21/2015', 3.9)
    expect((await market()).weekOf).toBe(SAVED_QUOTE.weekOf)
  })
})
