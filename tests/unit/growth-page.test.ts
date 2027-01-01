import { strict as assert } from 'node:assert'
import { it } from 'vitest'
import { cloneState, DEFAULT_STATE, sanitizeName, sanitizeYears, validate } from '@/components/growth/inputs'
import { decodeState, encodeState } from '@/components/growth/share'
import { csvCell, roundCents, toCsv } from '@/components/suite/csv'
import { ease, lerpChart } from '@/components/suite/motion'
import { niceScale, yearTicks } from '@/components/suite/scale'
import { groupThousands, sanitizeMoney, sanitizeRate } from '@/components/suite/typed'

it('money keeps digits and two decimals only', () => {
  assert.equal(sanitizeMoney('-5,000abc'), '5000')
  assert.equal(sanitizeMoney('$1,234.567'), '1234.56')
  assert.equal(sanitizeMoney('1.2.3'), '1.23')
  assert.equal(sanitizeMoney('.5'), '0.5')
  assert.equal(sanitizeMoney('007'), '7')
  assert.equal(sanitizeMoney('0'), '0')
  assert.equal(sanitizeMoney(''), '')
  assert.equal(sanitizeMoney('1e9'), '19')
})

it('rates allow one minus sign and two decimals', () => {
  assert.equal(sanitizeRate('7.255'), '7.25')
  assert.equal(sanitizeRate('-2.5'), '-2.5')
  assert.equal(sanitizeRate('−2'), '-2')
  assert.equal(sanitizeRate('2-5'), '25')
  assert.equal(sanitizeRate('-3', { allowNegative: false }), '3')
  assert.equal(sanitizeRate('abc'), '')
})

it('years are whole numbers of at most two digits', () => {
  assert.equal(sanitizeYears('2.5'), '25')
  assert.equal(sanitizeYears('1000'), '10')
  assert.equal(sanitizeYears('-4'), '4')
})

it('names lose control characters and are capped', () => {
  assert.equal(sanitizeName('Index\u0000 fund\n'), 'Index fund')
  assert.equal(sanitizeName('x'.repeat(80)).length, 40)
  assert.equal(sanitizeName('<b>401k</b>'), '<b>401k</b>')
})

it('thousands grouping for display', () => {
  assert.equal(groupThousands('1234567.5'), '1,234,567.5')
  assert.equal(groupThousands('999'), '999')
  assert.equal(groupThousands(''), '')
})

it('the default state is valid', () => {
  const { errors, values } = validate(DEFAULT_STATE)
  assert.deepEqual(errors, {})
  assert.deepEqual(values, {
    years: 20,
    inflationPct: 0,
    scenarios: [
      { name: 'Scenario 1', start: 10000, monthly: 500, ratePct: 5 },
      { name: 'Scenario 2', start: 10000, monthly: 500, ratePct: 8 },
    ],
  })
})

it('linked amounts copy the first scenario; unlinked keep their own', () => {
  const state = cloneState(DEFAULT_STATE)
  state.scenarios[1].start = '99'
  state.scenarios[1].monthly = '1'
  assert.equal(validate(state).values!.scenarios[1].start, 10000)
  state.linked = false
  const { values } = validate(state)
  assert.equal(values!.scenarios[1].start, 99)
  assert.equal(values!.scenarios[1].monthly, 1)
})

it('years must be a whole number from 1 to 60', () => {
  for (const bad of ['', '0', '61', '2.5']) {
    const state = { ...cloneState(DEFAULT_STATE), years: bad }
    const { errors, values } = validate(state)
    assert.ok(errors.years, `"${bad}" should be rejected`)
    assert.equal(values, null)
  }
  assert.equal(validate({ ...cloneState(DEFAULT_STATE), years: '60' }).values!.years, 60)
})

it('rates outside −50% to 50% or empty are rejected per scenario', () => {
  const state = cloneState(DEFAULT_STATE)
  state.scenarios[1].rate = '75'
  let result = validate(state)
  assert.ok(result.errors.rate1)
  assert.equal(result.errors.rate0, undefined)
  state.scenarios[1].rate = ''
  result = validate(state)
  assert.ok(result.errors.rate1)
  state.scenarios[1].rate = '-50'
  assert.equal(validate(state).values!.scenarios[1].ratePct, -50)
})

it('empty amounts count as zero; huge ones are rejected', () => {
  const state = cloneState(DEFAULT_STATE)
  state.scenarios[0].start = ''
  state.scenarios[0].monthly = ''
  assert.equal(validate(state).values!.scenarios[0].start, 0)
  state.scenarios[0].start = '2000000000'
  assert.ok(validate(state).errors.start0)
})

it('inflation is only checked when it is switched on', () => {
  const state = cloneState(DEFAULT_STATE)
  state.inflation = '99'
  assert.equal(validate(state).values!.inflationPct, 0)
  state.inflationOn = true
  assert.ok(validate(state).errors.inflation)
  state.inflation = '2.5'
  assert.equal(validate(state).values!.inflationPct, 2.5)
})

it('a blank name falls back to a numbered one', () => {
  const state = cloneState(DEFAULT_STATE)
  state.scenarios[0].name = '   '
  assert.equal(validate(state).values!.scenarios[0].name, 'Scenario 1')
})

it('a state survives the trip through a link', () => {
  const state = cloneState(DEFAULT_STATE)
  state.years = '35'
  state.linked = false
  state.inflationOn = true
  state.inflation = '2.5'
  state.scenarios[0] = { name: '401(k) & match', start: '25000', monthly: '1200.50', rate: '6.5' }
  state.scenarios[1] = { name: 'Savings #2', start: '0', monthly: '300', rate: '-1' }
  assert.deepEqual(decodeState(`#${encodeState(state)}`), state)
})

it('no fragment, or an unrelated one, decodes to nothing', () => {
  assert.equal(decodeState(''), null)
  assert.equal(decodeState('#'), null)
  assert.equal(decodeState('#section-2'), null)
})

it('values read from a link are re-sanitised', () => {
  const state = decodeState('#y=999&l=0&io=1&i=-4&n1=%3Cscript%3Ealert(1)%3C/script%3E&s1=-50abc&m1=1e99&r1=12.3456&r2=abc')!
  assert.equal(state.years, '99')
  assert.equal(state.inflation, '4')
  assert.equal(state.scenarios[0].name, '<script>alert(1)</script>')
  assert.equal(state.scenarios[0].start, '50')
  assert.equal(state.scenarios[0].monthly, '199')
  assert.equal(state.scenarios[0].rate, '12.34')
  assert.equal(state.scenarios[1].rate, '')
  // Missing keys fall back to the defaults.
  assert.equal(state.scenarios[1].name, 'Scenario 2')
})

it('CSV cells are quoted and formula prefixes neutralised', () => {
  assert.equal(csvCell('=SUM(A1:A9)'), "'=SUM(A1:A9)")
  assert.equal(csvCell('+1'), "'+1")
  assert.equal(csvCell('@cmd'), "'@cmd")
  assert.equal(csvCell('Plan, "B"'), '"Plan, ""B"""')
  assert.equal(csvCell(-12.5), '-12.5')
  assert.equal(csvCell(Number.NaN), '')
  assert.equal(toCsv(['Year', 'Balance'], [[1, 10.5], [2, 21]]), 'Year,Balance\r\n1,10.5\r\n2,21')
  assert.equal(roundCents(10.005 + 0.004), 10.01)
})

it('axis scales start at zero and end on a clean number', () => {
  assert.deepEqual(niceScale(343778.24).ticks, [0, 100000, 200000, 300000, 400000])
  assert.deepEqual(niceScale(232643).ticks, [0, 100000, 200000, 300000])
  assert.deepEqual(niceScale(180000).ticks, [0, 50000, 100000, 150000, 200000])
  assert.equal(niceScale(1000).max, 1000)
  assert.deepEqual(niceScale(0).ticks, [0, 1])
  for (const max of [3, 87, 1234, 99999, 5.5e6, 1.9e9]) {
    const scale = niceScale(max)
    assert.ok(scale.max >= max, `${scale.max} should cover ${max}`)
    assert.ok(scale.ticks.length >= 3 && scale.ticks.length <= 7)
    assert.equal(scale.ticks[0], 0)
  }
})

it('year ticks always include the first and last year', () => {
  assert.deepEqual(yearTicks(20, 6), [0, 5, 10, 15, 20])
  assert.deepEqual(yearTicks(1, 6), [0, 1])
  assert.deepEqual(yearTicks(7, 4), [0, 2, 4, 7])
  for (const years of [1, 3, 7, 13, 20, 33, 47, 60]) {
    const ticks = yearTicks(years, 6)
    assert.equal(ticks[0], 0)
    assert.equal(ticks.at(-1), years)
    assert.ok(ticks.length <= 8)
  }
})

it('the ease starts at 0, ends at 1 and never reverses', () => {
  assert.equal(ease(0), 0)
  assert.equal(ease(1), 1)
  let previous = 0
  for (let t = 0.05; t <= 1; t += 0.05) {
    assert.ok(ease(t) >= previous)
    previous = ease(t)
  }
})

it('chart tween interpolates numbers and arrays element-wise', () => {
  const from = { years: 10, max: 100, a: [0, 10], b: [0, 20] }
  const to = { years: 20, max: 300, a: [0, 30], b: [0, 60] }
  assert.deepEqual(lerpChart(from, to, 0.5), { years: 15, max: 200, a: [0, 20], b: [0, 40] })
  assert.deepEqual(lerpChart(from, to, 1), to)
  assert.deepEqual(lerpChart<typeof to>({}, to, 0), to)
})

