import { strict as assert } from 'node:assert'
import { it } from 'vitest'
import { compare, project, resample, scheduleRows, summarize } from '@/engine/growth'

const near = (actual: number, expected: number, tolerance = 0.005) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`)

/** Future value of a lump sum plus an ordinary annuity, compounded monthly. */
function closedForm(start: number, monthly: number, ratePct: number, years: number) {
  const r = ratePct / 100 / 12
  const n = years * 12
  if (r === 0) return start + monthly * n
  const growth = Math.pow(1 + r, n)
  return start * growth + (monthly * (growth - 1)) / r
}

it('matches the closed-form future value', () => {
  for (const [start, monthly, rate, years] of [
    [10000, 500, 5, 20],
    [10000, 500, 8, 20],
    [0, 250, 7, 30],
    [50000, 0, 6.5, 10],
    [1000, 100, -3, 5],
  ]) {
    const points = project({ start, monthly, ratePct: rate, years })
    near(points.at(-1)!.balance, closedForm(start, monthly, rate, years), 0.01)
  }
})

it('the documented example: $10,000 + $500 a month at 5% for 20 years', () => {
  const summary = summarize(project({ start: 10000, monthly: 500, ratePct: 5, years: 20 }))
  near(summary.finalBalance, 232643.24)
  assert.equal(summary.contributed, 10000 + 500 * 240)
  near(summary.growth, 232643.24 - 130000)
  near(summary.roi!, (232643.24 - 130000) / 130000, 1e-6)
  near(summary.multiple!, 232643.24 / 130000, 1e-6)
})

it('one point per month, starting at month 0', () => {
  const points = project({ start: 100, monthly: 10, ratePct: 4, years: 3 })
  assert.equal(points.length, 37)
  assert.deepEqual(points[0], { month: 0, balance: 100, contributed: 100 })
  assert.equal(points.at(-1)!.month, 36)
})

it('a zero rate only adds contributions', () => {
  const summary = summarize(project({ start: 1000, monthly: 100, ratePct: 0, years: 2 }))
  assert.equal(summary.finalBalance, 3400)
  assert.equal(summary.growth, 0)
  assert.equal(summary.roi, 0)
})

it('nothing in gives no ROI rather than a division by zero', () => {
  const summary = summarize(project({ start: 0, monthly: 0, ratePct: 8, years: 10 }))
  assert.equal(summary.finalBalance, 0)
  assert.equal(summary.roi, null)
  assert.equal(summary.multiple, null)
})

it('a negative rate loses money and never goes below zero', () => {
  const points = project({ start: 10000, monthly: 0, ratePct: -50, years: 60 })
  const summary = summarize(points)
  assert.ok(summary.growth < 0)
  assert.ok(points.every((p) => p.balance >= 0))
})

it('inflation deflates balances and contributions to today’s dollars', () => {
  const nominal = project({ start: 10000, monthly: 500, ratePct: 5, years: 20 })
  const real = project({ start: 10000, monthly: 500, ratePct: 5, years: 20, inflationPct: 3 })
  near(real.at(-1)!.balance, nominal.at(-1)!.balance / Math.pow(1.03, 20), 0.01)
  // Month 12 contribution total: start + 12 payments, each deflated at its own month.
  let expected = 10000
  for (let m = 1; m <= 12; m += 1) expected += 500 / Math.pow(1.03, m / 12)
  near(real[12].contributed, expected, 1e-6)
  assert.ok(real.at(-1)!.contributed < nominal.at(-1)!.contributed)
  assert.equal(real[0].balance, 10000)
})

it('a return equal to inflation keeps a lump sum roughly flat in real terms', () => {
  // 3% compounded monthly is a touch above a 3% effective annual rate.
  const real = project({ start: 10000, monthly: 0, ratePct: 3, years: 10, inflationPct: 3 })
  near(real.at(-1)!.balance, 10000, 50)
})

it('compare names the leader and the gap', () => {
  assert.deepEqual(compare(100, 250), { leader: 1, gap: 150 })
  assert.deepEqual(compare(250, 100), { leader: 0, gap: 150 })
  assert.deepEqual(compare(100, 100.001), { leader: null, gap: 0 })
})

it('schedule rows by year and by month', () => {
  const a = project({ start: 10000, monthly: 500, ratePct: 5, years: 3 })
  const b = project({ start: 10000, monthly: 500, ratePct: 8, years: 3 })
  const yearly = scheduleRows(a, b, 'year')
  const monthly = scheduleRows(a, b, 'month')
  assert.equal(yearly.length, 3)
  assert.equal(monthly.length, 36)
  assert.equal(yearly[2].month, 36)
  assert.equal(yearly[2].balanceA, a[36].balance)
  assert.equal(yearly[2].difference, b[36].balance - a[36].balance)
  assert.ok(yearly[2].difference > 0)
  assert.equal(monthly[0].period, 1)
})

it('resample keeps the end points and the requested length', () => {
  const points = project({ start: 10000, monthly: 500, ratePct: 5, years: 7 })
  const values = resample(points, 'balance', 96)
  assert.equal(values.length, 96)
  assert.equal(values[0], points[0].balance)
  near(values[95], points.at(-1)!.balance, 1e-6)
  assert.ok(values.every((v, i) => i === 0 || v >= values[i - 1]))
})

