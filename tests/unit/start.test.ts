import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { compareStart, describeStart, startRows, type StartInput } from '@/engine/start'
import { decodeState, DEFAULT_STATE, encodeState, validate } from '@/components/start/inputs'
import { moneyWhole } from '@/components/suite/format'
import { between, upTo } from './helpers/numbers'

const SAVERS: StartInput = { early: { from: 25, stop: 35, monthly: 300 }, late: { from: 35, monthly: 300 }, end: 65, ratePct: 7, inflationPct: 0 }
/** What $1 a month becomes: the textbook sum of a series. */
const series = (ratePct: number, years: number) => { const r = ratePct / 1200; return r === 0 ? years * 12 : ((1 + r) ** (years * 12) - 1) / r }
const grown = (ratePct: number, years: number) => (1 + ratePct / 1200) ** (years * 12)

describe('early against late', () => {
  it('matches the textbook sums', () => {
    const { early, late, leader, gap } = compareStart(SAVERS)
    expect(early.summary.finalBalance).toBeCloseTo(300 * series(7, 10) * grown(7, 30), 4)
    expect(late.summary.finalBalance).toBeCloseTo(300 * series(7, 30), 4)
    expect([early.summary.contributed, late.summary.contributed, leader]).toEqual([36_000, 108_000, 'early'])
    expect(gap).toBeCloseTo(early.summary.finalBalance - late.summary.finalBalance, 6)
  })
  it('keeps to the ages', () => {
    const { early, late, years } = compareStart(SAVERS)
    expect([years, early.points.length, late.points.length]).toEqual([40, 481, 481])
    expect(early.points[120].contributed).toBe(36_000)
    expect(early.points[480].contributed).toBe(36_000)
    expect([late.points[120].balance, late.points[121].balance]).toEqual([0, 300])
  })
  it('leaves only what was put in when nothing grows', () => {
    const { early, late, leader } = compareStart({ ...SAVERS, ratePct: 0 })
    expect([early.summary.finalBalance, late.summary.finalBalance, leader]).toEqual([36_000, 108_000, 'late'])
  })
  it('says when Late passes Early, and only then', () => {
    expect(compareStart(SAVERS).passedAt).toBeNull()
    const { passedAt, early, late } = compareStart({ ...SAVERS, late: { from: 30, monthly: 300 } })
    expect(passedAt).toBe(47)
    const at = (age: number) => late.points[(age - 25) * 12].balance - early.points[(age - 25) * 12].balance
    expect(at(47)).toBeLessThan(0)
    expect(at(48)).toBeGreaterThan(0)
    // Never ahead, so never passed.
    expect(compareStart({ ...SAVERS, early: { ...SAVERS.early, monthly: 0 } }).passedAt).toBeNull()
  })
  it('finds what Late needs to end level, and never rewards waiting', () => {
    let checked = 0
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 60 }), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }),
      upTo(5_000).map((n) => n + 1), between(-10, 20), between(0, 10),
      (from, stops, waits, more, monthly, ratePct, inflationPct) => {
        const input = { early: { from, stop: from + stops, monthly }, late: { from: from + waits, monthly }, end: from + Math.max(stops, waits) + more, ratePct, inflationPct }
        const model = compareStart(input)
        const level = compareStart({ ...input, late: { ...input.late, monthly: model.toMatch } })
        expect(Math.abs(level.late.summary.finalBalance / level.early.summary.finalBalance - 1)).toBeLessThan(1e-9)
        if (ratePct >= 0) model.waits.forEach(({ finalBalance }, i) => i && expect(finalBalance).toBeLessThan(model.waits[i - 1].finalBalance))
        checked++
      },
    ))
    expect(checked).toBeGreaterThan(90)
  })
  it('counts inflation from the day Early starts', () => {
    const [plain, real] = [compareStart(SAVERS), compareStart({ ...SAVERS, inflationPct: 3 })]
    expect(real.late.summary.finalBalance).toBeCloseTo(plain.late.summary.finalBalance / 1.03 ** 40, 4)
    expect(real.toMatch).toBeCloseTo(plain.toMatch, 6)
  })
})

it('the schedule has a row for each birthday or month', () => {
  const model = compareStart(SAVERS)
  const [years, months] = [startRows(model, 'year'), startRows(model, 'month')]
  expect([years.length, months.length]).toEqual([40, 480])
  expect(years.at(-1)).toMatchObject({ period: 40, early: { balance: model.early.summary.finalBalance } })
})

it('the words tell both stories and who wins', () => {
  const say = (change: Partial<StartInput>) => describeStart(compareStart({ ...SAVERS, ...change }), moneyWhole)
  expect(say({})).toBe('Early puts in $36,000 from age 25 to 35 and has $421,453 at 65. Late puts in $108,000 from age 35 to 65 and has $365,991 at 65. Early finishes $55,461 ahead.')
  expect(say({ late: { from: 30, monthly: 300 } })).toContain('Late finishes $118,864 ahead, after passing Early at age 47.')
  expect(say({ inflationPct: 3 })).toContain('in the dollars of age 25')
  expect(say({ early: { from: 25, stop: 35, monthly: 0 }, late: { from: 35, monthly: 0 } })).toBe('Enter a monthly amount to see the comparison.')
})

describe('the form', () => {
  const wrong = (change: Partial<typeof DEFAULT_STATE>) => Object.keys(validate({ ...DEFAULT_STATE, ...change }).errors)
  it('starts with an example that works', () => {
    expect(validate(DEFAULT_STATE)).toEqual({ errors: {}, values: SAVERS })
  })
  it('names the box to correct, and not the ones that depend on it', () => {
    expect(wrong({ from: '' })).toEqual(['from'])
    expect(wrong({ from: '35' })).toEqual(['stop', 'lateFrom'])
    expect(wrong({ stop: '25' })).toEqual(['stop'])
    expect(wrong({ end: '35' })).toEqual(['end'])
    expect(wrong({ stop: '66' })).toEqual(['end'])
    expect(wrong({ end: '101' })).toEqual(['end'])
    expect(wrong({ rate: '51' })).toEqual(['rate'])
    // Only the boxes in sight count.
    expect(wrong({ lateMonthly: '2000000000', inflation: '99' })).toEqual([])
    expect(wrong({ same: false, lateMonthly: '2000000000', inflationOn: true, inflation: '99' })).toEqual(['lateMonthly', 'inflation'])
  })
  it('survives the trip through a link, which is cleaned on the way in', () => {
    const state = { ...DEFAULT_STATE, from: '18', same: false, lateMonthly: '450.5', rate: '-2', inflationOn: true, inflation: '2.5' }
    expect(decodeState(`#${encodeState(state)}`)).toEqual(state)
    for (const other of ['', '#', '#results']) expect(decodeState(other)).toBeNull()
    expect(decodeState('#f=-3x0&m=1,200&r=abc')).toEqual({ ...DEFAULT_STATE, from: '30', monthly: '1200', rate: '' })
  })
})
