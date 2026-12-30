import fc from 'fast-check'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import nightMap from '@/data/places/night-map.json'
import { RoofChart } from '@/components/charts/RoofChart'
import { folds, NARROW } from '@/components/charts/folds'
import { areaOf, filledHouse, houseHeight, houseOutline } from '@/components/charts/house'
import { byState, lightUp, nearestLight, readCounties, streetOf, type NightMap } from '@/components/charts/night-lights'
import { edgeCrossings, insights, mayEnd, planeAt, planePaths, reachLine, regionLabels, stretches, strokes, toneOf, withoutDashes } from '@/components/charts/roof-geometry'
import { edgeLabels, type EdgeLabel, frontPrices } from '@/components/charts/roof-labels'
import { axisMax, besideLine, clamp, linear, roundUp, ticks, ticksIn } from '@/components/charts/scale'
import { buildRoof, contour, evaluate, incomeCeilings, placeOf, shareWithin, spotFinder, walk, type Patch, type Roof, type Scenario, type Segment, type Spot } from '@/engine'
import { getArea } from '@/server/places'
import { between } from './helpers/numbers'
import { buyer, RATES, scenarioArb } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const money = between(1, 5e7)

describe('axes', () => {
  it('rounds up to a number people use, and never below the value', () => {
    expect([1, 7, 101_000, 184_000, 340_000, 961_000].map(roundUp)).toEqual([1, 8, 150_000, 200_000, 400_000, 1_000_000])
    fc.assert(fc.property(money, (n) => {
      const up = roundUp(n)
      expect(up).toBeGreaterThanOrEqual(n * (1 - 1e-9))
      expect(up).toBeLessThanOrEqual(n * 1.51)
    }), runs(300))
  })
  it('spaces ticks evenly on round numbers, close to as many as asked for', () => {
    fc.assert(fc.property(money, fc.integer({ min: 2, max: 9 }), (max, count) => {
      const all = ticks(max, count)
      expect(all.length).toBeGreaterThanOrEqual(1)
      expect(all.length).toBeLessThanOrEqual(count)
      const lead = Number(all[0].toPrecision(3)) / 10 ** Math.floor(Math.log10(all[0] * (1 + 1e-9)))
      expect([1, 2, 2.5, 5].some((s) => Math.abs(s - lead) < 1e-6), `${all[0]}`).toBe(true)
      all.forEach((v, i) => expect(v).toBeCloseTo(all[0] * (i + 1), 3))
      expect(all.at(-1)! + all[0]).toBeGreaterThan(max)
    }), runs(300))
    expect(ticks(100, 5)).toEqual([20, 40, 60, 80, 100])
    expect(ticksIn(200_000, 480_000, 4)).toEqual([300_000, 400_000])
  })
  it('holds an axis still while the value stays in the middle of it', () => {
    const first = axisMax(110_000, 1.75, 60_000)
    expect(first).toBe(200_000)
    expect(axisMax(170_000, 1.75, 60_000, first)).toBe(first)
    expect(axisMax(190_000, 1.75, 60_000, first)).toBeGreaterThan(first)
    expect(axisMax(20_000, 1.75, 60_000, first)).toBeLessThan(first)
    expect(axisMax(0, 1.75, 60_000)).toBe(60_000)
  })
})

describe('a label beside a level line', () => {
  const size = { width: 60, height: 14 }
  const curveArb = fc.array(between(0, 200), { minLength: 60, maxLength: 200 }).map((ys) => ys.map((y, i): [number, number] => [i * 3, y]))
  it('never sits on the curve or on another label', () => {
    let placed = 0
    fc.assert(fc.property(curveArb, between(40, 160), fc.integer({ min: 0, max: 300 }), (rough, line, at) => {
      // Smoothed, because a rate history wanders and doesn't jump about.
      const curve = rough.map(([x], i): [number, number] => [x, rough.slice(Math.max(0, i - 12), i + 13).reduce((s, [, y], _, all) => s + y / all.length, 0)])
      const taken = [{ x0: at, x1: at + 50, y0: line - 30, y1: line }]
      const spot = besideLine(curve, line, size, taken)
      if (!spot) return
      placed++
      const [y0, y1] = spot.above ? [line - 20, line - 6] : [line + 6, line + 20]
      const [x0, x1] = [spot.x, spot.x + size.width]
      for (const [x, y] of curve) if (x >= x0 && x <= x1) expect(y > y0 && y < y1, `curve at ${x}, ${y}`).toBe(false)
      expect(x1).toBeLessThanOrEqual(curve.at(-1)![0])
      for (const t of taken) expect(t.x1 > x0 && t.x0 < x1 && t.y1 > y0 && t.y0 < y1).toBe(false)
    }), runs(300))
    expect(placed).toBeGreaterThan(50)
  })
  it('prefers the clear paper above, and says when there is none', () => {
    const flat = (y: number) => Array.from({ length: 50 }, (_, i): [number, number] => [i * 4, y])
    expect(besideLine(flat(150), 100, size)).toEqual({ x: 0, above: true })
    expect(besideLine(flat(50), 100, size)).toEqual({ x: 0, above: false })
    const waves = Array.from({ length: 50 }, (_, i): [number, number] => [i * 4, i % 6 < 3 ? 60 : 140])
    expect(besideLine(waves, 100, size)).toBeNull()
  })
})

describe('prices in the front view on a phone', () => {
  it('stand on their line, clear of the curve, the dotted line and each other', () => {
    let [labels, moved] = [0, 0]
    const rural = { program: 'usda', usdaArea: true } as const
    const people = [40, 80, 110, 200, 300, 400, 700, 1_000].flatMap((income) => [10, 30, 60, 150, 400].flatMap((cash) =>
      [{}, rural].map((more) => buyer({ annualIncome: income * 1_000, cash: cash * 1_000, ...more }))))
    for (const id of ['us', 'fips-06075', 'district-of-columbia-dc']) for (const s of people) for (const width of [282, 326]) {
      const place = placeOf(getArea(id)!)
      const finder = spotFinder(s, place, RATES)
      const stops = incomeCeilings(s, place).map((c) => c.line)
      const [maxIncome, maxCash] = [axisMax(s.annualIncome, 1.75, 60_000), axisMax(s.cash, 2, 40_000)]
      const top = Math.max(1, ...[maxIncome, ...stops.filter((v) => v < maxIncome)].map((v) => finder(v)(maxCash).price))
      const front = walk((v) => finder(v)(s.cash), 0, maxIncome, 24, maxIncome / 4000, stops)
      const [x, rise, pin] = [linear(0, maxIncome, 0, width), linear(0, top, 84, 6), { x: (s.annualIncome / maxIncome) * width, price: finder(s.annualIncome)(s.cash).price }]
      const all = frontPrices(front, top > 1 ? ticks(top, 3) : [], x, rise, pin, 12.5)
      const boxes = all.map((l) => ({ x0: l.x, x1: l.x + l.width, y0: l.y - l.height, y1: l.y }))
      const where = `${id} $${s.annualIncome} $${s.cash} ${s.program} ${width}px`
      all.forEach((l, i) => {
        labels++
        if (l.x > 4) moved++
        const b = boxes[i]
        expect(b.x1, where).toBeLessThanOrEqual(width)
        // On its line or hanging from it, and never struck through by it.
        const line = rise(ticks(top, 3)[i])
        expect(l.inside ? b.y0 - line : line - b.y1, where).toBeCloseTo(l.inside ? 5 : 4, 6)
        for (const r of front) for (let k = 0; k <= 40; k++) {
          const [px, py] = [x(r.from + ((r.to - r.from) * k) / 40), rise(r.priceFrom + ((r.priceTo - r.priceFrom) * k) / 40)]
          if (px > b.x0 - 1 && px < b.x1 + 1) expect(py > b.y0 - 1 && py < b.y1 + 1, `${where}: the curve runs through ${l.text}`).toBe(false)
        }
        if (pin.x > b.x0 && pin.x < b.x1) expect(rise(pin.price), `${where}: the dotted line runs through ${l.text}`).toBeLessThan(b.y0)
        boxes.slice(0, i).forEach((o) => expect(o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1, `${where}: ${l.text} touches another price`).toBe(false))
      })
    }
    expect(labels).toBeGreaterThan(800)
    expect(moved).toBeGreaterThan(20)
    expect(moved).toBeLessThan(labels / 4)
  })
})

describe('the filling house', () => {
  it('fills exactly the share of the drawing it claims', () => {
    fc.assert(fc.property(between(0, 1), between(10, 80), (share, w) => {
      expect(areaOf(filledHouse(w, share)) / areaOf(houseOutline(w))).toBeCloseTo(share, 6)
      const top = Math.max(...filledHouse(w, share).map(([, y]) => -y))
      expect(top).toBeLessThanOrEqual(houseHeight(w) + 1e-9)
    }), runs(300))
  })
})

describe('the street', () => {
  it('lights the same share of homes the engine counts', () => {
    for (const id of ['travis-county-tx', 'franklin-county-oh', 'san-francisco-ca', 'us']) {
      const area = getArea(id)!
      for (const price of [90_000, 340_000, 1_400_000]) {
        const { houses, top, floor } = streetOf(area, price, 100, 300)
        const lit = houses.filter((h) => h.on).length
        expect(Math.abs(lit - 100 * shareWithin(area.values, price, area.valueIndex)), `${id} ${price}`).toBeLessThanOrEqual(1)
        expect(houses.every((h, i) => i === 0 || h.value >= houses[i - 1].value)).toBe(true)
        // Each house is the middle one of the hundredth it stands for. The dearest homes are only known to be "over $2 million".
        houses.forEach((h, i) => { if (h.value < 1_900_000) expect(100 * shareWithin(area.values, h.value, area.valueIndex)).toBeCloseTo(i + 0.5, 1) })
        expect(top).toBeGreaterThan(price)
        expect((floor / top) * 300).toBeGreaterThanOrEqual(6.5)
      }
    }
  })
})

describe('the night map', () => {
  const map = nightMap as unknown as NightMap
  const counties = readCounties(map, 281.2)
  it('has one position and one value for every light, cheapest first in each county', () => {
    expect(map.x).toHaveLength(map.value.length)
    expect(map.y).toHaveLength(map.value.length)
    expect(counties.at(-1)!.to).toBe(map.value.length)
    for (const c of counties) for (let i = c.from + 1; i < c.to; i++) expect(map.value[i]).toBeGreaterThanOrEqual(map.value[i - 1])
  })
  it('turns on exactly the homes this buyer could pay for, judged by the full engine', () => {
    const s = buyer({ firstTimeBuyer: true })
    const lit = lightUp(counties, map.value, s, RATES)
    // Every 40th county, priced the long way round.
    for (let i = 0; i < counties.length; i += 40) {
      const c = counties[i]
      const price = evaluate(s, placeOf(getArea(`fips-${c.fips}`)!, 281.2), RATES).best?.price ?? 0
      expect(Math.abs(lit.prices[i] - price), `${c.name}, ${c.state}`).toBeLessThan(price * 0.004 + 1)
      const on = map.value.slice(c.from, c.to).filter((v) => v * 1000 <= lit.prices[i]).length
      expect(lit.on[i]).toBe(on)
    }
    const rows = byState(counties, lit)
    expect(rows.reduce((n, r) => n + r.on, 0)).toBe(lit.total)
    expect(rows.reduce((n, r) => n + r.all, 0)).toBe(map.value.length)
  })
  it('never turns lights off when a buyer earns or saves more', () => {
    const at = (change: Partial<Scenario>) => lightUp(counties, map.value, buyer(change), RATES).total
    expect(at({ annualIncome: 140_000 })).toBeGreaterThan(at({}))
    expect(at({ cash: 120_000 })).toBeGreaterThan(at({}))
    expect(at({ annualIncome: 0, cash: 0 })).toBe(0)
  })
  it('finds the closest light to a click', () => {
    fc.assert(fc.property(between(0, map.width), between(0, map.height), (x, y) => {
      const far = (i: number) => Math.hypot(map.x[i] / 10 - x, map.y[i] / 10 - y)
      const least = map.x.reduce((m, _, i) => Math.min(m, far(i)), Infinity)
      const found = nearestLight(map, x, y, 20)
      expect(found === null, `${x}, ${y}`).toBe(least > 20)
      if (found !== null) expect(far(found)).toBeCloseTo(least, 9)
    }), runs(80))
  })
})

describe('the roof as drawn', () => {
  const size = { width: 476, height: 438 }
  /** `room`: how far the axes go past this buyer, or as far as on the page. */
  const draw = (s: Scenario, id: string, finest = 1 / 500, room: number | 'page' = 1.8) => {
    const place = placeOf(getArea(id)!)
    const finder = spotFinder(s, place, RATES)
    const [maxIncome, maxCash] = room === 'page' ? [axisMax(s.annualIncome, 1.75, 60_000), axisMax(s.cash, 2, 40_000)] : [s.annualIncome * room, s.cash * room]
    const domain = { income: [0, maxIncome] as [number, number], cash: [0, maxCash] as [number, number] }
    const roof = buildRoof(finder, domain, { columns: 8, rows: 40, finest, stops: incomeCeilings(s, place).map((c) => c.line) })
    const x = linear(0, domain.income[1], 0, size.width)
    const y = linear(0, domain.cash[1], size.height, 0)
    return { finder, domain, roof, x, y }
  }
  const same = (n: number) => n
  const who = scenarioArb.filter((s) => s.annualIncome > 30_000 && s.cash > 10_000)
  /** The axes hold still while someone drags, so the pin can be anywhere from the lower left to close to the top right. */
  const rooms = between(1.12, 3)

  it('colors income planes by down payment, and the others by what decides', () => {
    const tone = (ltv: number) => toneOf({ price: 1, decidedBy: 'income', ltv, parked: false } as Parameters<typeof toneOf>[0])
    expect([0, 0.8, 0.8001, 0.85, 0.9, 0.9001, 0.95, 0.951, 0.965, 1].map(tone)).toEqual(
      ['income-0', 'income-0', 'income-1', 'income-1', 'income-2', 'income-3', 'income-3', 'income-4', 'income-4', 'income-4'])
    expect(toneOf({ price: 1, decidedBy: 'cash', ltv: 0.97, parked: false } as Parameters<typeof toneOf>[0])).toBe('cash')
  })

  it('covers the whole sheet with finite shapes', () => {
    fc.assert(fc.property(who, fc.constantFrom('travis-county-tx', 'san-francisco-ca', 'miami-dade-county-fl'), (s, id) => {
      const { roof, x, y } = draw(s, id)
      const paths = planePaths(roof, x, y)
      expect(paths.length).toBeGreaterThan(0)
      for (const [, d] of paths) expect(d).not.toMatch(/NaN|Infinity/)
      expect(strokes(folds(roof, x, y), x, y)).not.toMatch(/NaN|Infinity/)
    }), runs(25))
  })
  it('names a region only where that rule really decides, under the whole label', () => {
    let named = 0
    fc.assert(fc.property(who, fc.constantFrom('travis-county-tx', 'san-francisco-ca'), rooms, fc.integer({ min: 100, max: 320 }), between(0.05, 0.95), between(0.05, 0.95), (s, id, room, wide, u, v) => {
      const { finder, domain, roof, x, y } = draw(s, id, 1 / 500, room)
      const label = { width: wide, height: 40 }
      const lines = reachLine(roof, finder(s.annualIncome)(s.cash).price)
      const drawn = lines.flatMap(([x1, y1, x2, y2]) => Array.from({ length: 41 }, (_, i) => [x(x1 + ((x2 - x1) * i) / 40), y(y1 + ((y2 - y1) * i) / 40)]))
      for (const spot of regionLabels(roof, size, () => label, { income: s.annualIncome, cash: s.cash }, lines)) {
        named++
        const away = (px: number, py: number) => Math.hypot(Math.max(0, Math.abs(px - spot.x) - wide / 2), Math.max(0, Math.abs(py - spot.y) - 20))
        expect(away(x(s.annualIncome), y(s.cash)), 'distance to the pin').toBeGreaterThanOrEqual(30)
        expect(Math.min(...drawn.map(([px, py]) => away(px, py))), 'distance to the price line').toBeGreaterThan(5)
        // Everything under the label. A band of another color has to be thin enough for the halo around the letters,
        // which covers 3 pixels each way. Thin seams run through the income planes and may show.
        const own = (p: { decidedBy: string; parked: boolean }) => p.parked || p.decidedBy === spot.decidedBy
        const truth = (px: number, py: number) => finder(clamp(px / size.width, 0, 1) * domain.income[1])(clamp(1 - py / size.height, 0, 1) * domain.cash[1])
        for (let px = spot.x - wide / 2; px <= spot.x + wide / 2; px += 2) for (let py = spot.y - 20; py <= spot.y + 20; py += 2) {
          if (own(planeAt(roof, (px / size.width) * domain.income[1], (1 - py / size.height) * domain.cash[1])!.spot) || own(truth(px, py))) continue
          const hidden = (own(truth(px - 3, py)) && own(truth(px + 3, py))) || (own(truth(px, py - 3)) && own(truth(px, py + 3)))
          expect(hidden, `${id} ${JSON.stringify(s)}: ${spot.decidedBy} at ${px}, ${py}`).toBe(true)
        }
      }
      // With no line to keep clear of, the pin alone has to keep names away, wherever it is.
      for (const spot of regionLabels(roof, size, () => label, { income: u * domain.income[1], cash: v * domain.cash[1] })) {
        const [dx, dy] = [Math.max(0, Math.abs(u * size.width - spot.x) - wide / 2), Math.max(0, Math.abs((1 - v) * size.height - spot.y) - 20)]
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(29.9)
      }
    }), {
      ...runs(120),
      // The roomiest spot for "cash" here has a band running through it that is thinner than the cells of the search.
      examples: [[buyer({
        annualIncome: 1_018_087.47, monthlyDebts: 1_841.525, cash: 299_997.66, creditScore: 653, homeType: 'condo', reserveMonths: 8,
        ratePercent: 0.503, propertyTaxPercent: 1.52, insurancePerYear: 11_050, closingPercent: 3.339,
      }), 'miami-dade-county-fl', 2.26982116, 190, 0.5, 0.5]],
    })
    expect(named).toBeGreaterThan(40)
  })
  it('keeps a name clear of a thin stripe, wherever that runs', () => {
    // Up to three pixels of it lay under the right or the lower end of a name.
    const spot = (decidedBy: 'cash' | 'income') => ({ price: 300_000, decidedBy, parked: false, step: false as const, ltv: 0.9, program: 'fha' as const, key: decidedBy })
    const patch = (decidedBy: 'cash' | 'income', x: [number, number], [bottom, top]: [number, number]): Patch =>
      ({ spot: spot(decidedBy), x, bottom: [bottom, bottom], top: [top, top], priceBottom: [300_000, 300_000], priceTop: [300_000, 300_000] })
    const frame = { width: 440, height: 300 }
    // Its ends lie between the points of the coarse grid that is searched first.
    const label = { width: 106, height: 46 }
    const named = (strips: Patch[][]) => regionLabels({ domain: { income: [0, 440], cash: [0, 300] }, strips }, frame, () => label, { income: 0, cash: 0 }).find((n) => n.decidedBy === 'cash')
    let across = 0
    // Upright, and level. Rows of pixels count from the top, and cash from the bottom.
    for (let from = 60; from < 380; from += 0.5) {
      const name = named([[patch('cash', [0, from], [0, 300])], [patch('income', [from, from + 3], [0, 300])], [patch('cash', [from + 3, 440], [0, 300])]])
      if (!name) continue
      across++
      expect(name.x + label.width / 2 <= from || name.x - label.width / 2 >= from + 3, `a stripe from ${from}, a name at ${name.x}`).toBe(true)
    }
    for (let from = 60; from < 240; from += 0.5) {
      const name = named([[patch('cash', [0, 440], [0, 297 - from]), patch('income', [0, 440], [297 - from, 300 - from]), patch('cash', [0, 440], [300 - from, 300])]])
      if (!name) continue
      across++
      expect(name.y + label.height / 2 <= from || name.y - label.height / 2 >= from + 3, `a stripe from ${from}, a name at ${name.y}`).toBe(true)
    }
    expect(across).toBeGreaterThan(850)
  })
  it('prints a name across a dotted line only where every clear spot is much tighter', () => {
    fc.assert(fc.property(who, fc.constantFrom('travis-county-tx', 'san-francisco-ca'), rooms, fc.integer({ min: 80, max: 220 }), (s, id, room, wide) => {
      const { roof, x, y } = draw(s, id, 1 / 500, room)
      const pin = { income: s.annualIncome, cash: s.cash }
      const dotted: Segment[] = [[pin.income, pin.cash, pin.income, 0]]
      const names = (lines: Segment[], faint: Segment[]) => regionLabels(roof, size, () => ({ width: wide, height: 30 }), pin, lines, undefined, faint)
      const [free, faint, banned] = [names([], []), names([], dotted), names(dotted, [])]
      // No name is lost because of the dotted line.
      expect(faint.map((n) => n.decidedBy)).toEqual(free.map((n) => n.decidedBy))
      for (const n of faint) {
        const crosses = Math.abs(x(pin.income) - n.x) < wide / 2 && n.y + 15 > y(pin.cash)
        const clear = banned.find((b) => b.decidedBy === n.decidedBy)
        if (crosses && clear) expect(clear.room).toBeLessThanOrEqual(n.room / 4)
      }
    }), {
      ...runs(80),
      // A spot counted as clear or not depending on which ones had been tried before it, so the line cost this one its name for the income planes.
      examples: [[buyer({
        annualIncome: 209_082.36, monthlyDebts: 0, cash: 299_995.84, creditScore: 678, va: 'later', reserveMonths: 0, termYears: 20, down: { kind: 'dollars', value: 59_986 },
        ratePercent: 8.04, propertyTaxPercent: 1.647, closingPercent: 2.197, floridaResident: true,
      }), 'travis-county-tx', 1.1200094, 216]],
    })
  })
  it('reads out the same rule and price the engine gives', () => {
    const { finder, domain, roof } = draw(buyer(), 'travis-county-tx')
    for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
      const [income, cash] = [(domain.income[1] * i) / 12.3, (domain.cash[1] * j) / 12.7]
      const truth = finder(income)(cash)
      if (!truth.parked) expect(planeAt(roof, income, cash)!.spot.decidedBy).toBe(truth.decidedBy)
    }
  })
  it('labels a price where it meets the edge of the sheet', () => {
    // With this much cash, income decides near the top right corner, so both edges have something to say.
    const { finder, domain, roof } = draw(buyer({ cash: 160_000 }), 'travis-county-tx')
    const highest = finder(domain.income[1])(domain.cash[1]).price
    for (const share of [0.3, 0.5, 0.7, 0.8, 0.9, 0.95, 0.99]) {
      const { top, right } = edgeCrossings(roof, highest * share)
      expect(finder(top!)(domain.cash[1]).price / highest, `top, ${share}`).toBeCloseTo(share, 3)
      expect(finder(domain.income[1])(right!).price / highest, `right, ${share}`).toBeCloseTo(share, 3)
    }
    expect(edgeCrossings(roof, highest * 1.01)).toEqual({ top: null, right: null })
  })
  it('draws the line of a price unbroken, also where the price jumps or holds still over a whole region', () => {
    const typed = (value: number) => buyer({ annualIncome: 250_000, cash: 150_000, down: { kind: 'dollars', value } })
    let [crossed, held] = [0, 0]
    fc.assert(fc.property(who, fc.constantFrom('us', 'travis-county-tx', 'kings-county-ny'), rooms, (s, id, room) => {
      const { finder, domain, roof, x, y } = draw(s, id, 1 / 1000, room)
      const at = (px: number, py: number) => finder(clamp(px / size.width, 0, 1) * domain.income[1])(clamp(1 - py / size.height, 0, 1) * domain.cash[1])
      const mine = finder(s.annualIncome)(s.cash)
      if (mine.step || mine.decidedBy === 'down') held++
      for (const price of [mine.price, 1_000_000].filter((p) => p > 0)) {
        const enough = (px: number, py: number) => at(px, py).price >= price - 0.005
        const pieces = reachLine(roof, price)
        const line = pieces.map(([x1, y1, x2, y2]) => [x(x1), y(y1), x(x2), y(y2)])
        // Wherever one mix gets there and the next one to its right doesn't, the line runs between them.
        for (let py = size.height / 12; py < size.height; py += size.height / 12) {
          for (let px = 0, last = enough(0, py); px < size.width; px += 7) {
            const here = enough(px + 7, py)
            if (here !== last) {
              crossed++
              const drawn = line.some(([x1, y1, x2, y2]) => Math.min(y1, y2) <= py + 1 && Math.max(y1, y2) >= py - 1 && Math.min(x1, x2) <= px + 9 && Math.max(x1, x2) >= px - 2)
              expect(drawn, `${id} ${JSON.stringify(s)}: ${price} at ${px}, ${py}`).toBe(true)
            }
            last = here
          }
        }
        // And it runs nowhere else.
        for (const [x1, y1, x2, y2] of printed(strokes(pieces, x, y)).filter(([x1, y1, x2, y2], i) => i % 9 === 0 && Math.hypot(x2 - x1, y2 - y1) > 0.5)) {
          const around = [-3, 0, 3].flatMap((dx) => [-3, 0, 3].map((dy) => at((x1 + x2) / 2 + dx, (y1 + y2) / 2 + dy).price))
          expect(Math.min(...around), `${id} ${JSON.stringify(s)}: ${price}`).toBeLessThan(price)
          expect(Math.max(...around), `${id} ${JSON.stringify(s)}: ${price}`).toBeGreaterThan(price * 0.995)
        }
      }
    }), {
      ...runs(60),
      examples: [
        // Two down payments that decide the price for everyone who earns enough, and one so large that no price is lower.
        [typed(40_000), 'travis-county-tx', 1.8], [typed(20_000), 'us', 1.5], [typed(90_000), 'travis-county-tx', 2.2],
        // Saving for New York's tax on the whole price, which starts at a million.
        [buyer({ annualIncome: 400_000, cash: 118_000 }), 'kings-county-ny', 1.8], [buyer({ annualIncome: 250_000, cash: 220_000 }), 'kings-county-ny', 1.8],
        // A jumbo loan can only get so small. From there on more savings don't raise the price, and its line goes straight up.
        [buyer({ annualIncome: 553_000, cash: 3_000_000, monthlyDebts: 0, program: 'jumbo', debtLimitPercent: 41, termYears: 15, ratePercent: 2.5, reserveMonths: 1 }), 'us', 2.4],
        [buyer({ annualIncome: 1_152_000, cash: 3_000_000, monthlyDebts: 0, program: 'jumbo', ratePercent: 14 }), 'kings-county-ny', 2.1],
      ],
    })
    expect(crossed).toBeGreaterThan(300)
    expect(held).toBeGreaterThanOrEqual(4)
  })
  it('joins the pieces of a line into one stroke, whatever order they come in, and leaves out specks', () => {
    // A line that comes back within a few pixels of itself is a spur, and those are left out.
    const walkArb = fc.array(fc.tuple(between(8, 40), between(-30, 30)), { minLength: 2, maxLength: 60 })
    fc.assert(fc.property(walkArb, fc.integer(), (steps, seed) => {
      const points = steps.reduce((all, [dx, dy]) => [...all, [all.at(-1)![0] + dx, all.at(-1)![1] + dy]], [[0, 0]])
      const pieces = points.slice(1).map(([x2, y2], i): Segment => (Math.imul(seed, i + 1) & 1 ? [x2, y2, ...points[i]] as Segment : [...points[i], x2, y2] as Segment))
      const mixed = pieces.map((p, i) => [Math.imul(seed ^ i, 0x9e3779b1), p] as const).sort(([a], [b]) => a - b).map(([, p]) => p)
      const drawn = strokes([...mixed, [-500, 0, -499, 1], [-499, 1, -500, 1]], same, same)
      const corners = drawn.split(/[ML]/).slice(1).map((p) => p.split(' ').map(Number))
      expect(drawn.match(/M/g)).toHaveLength(1)
      if (corners[0][0] > corners.at(-1)![0]) corners.reverse()
      expect(corners).toHaveLength(points.length)
      corners.forEach(([x, y], i) => { expect(x).toBeCloseTo(points[i][0], 0); expect(y).toBeCloseTo(points[i][1], 0) })
    }), runs(200))
  })
  it('draws a line once when its pieces are shorter than half a pixel', () => {
    const at = (i: number): [number, number] => [0.4 * i, 0.2 * i]
    const pieces = Array.from({ length: 200 }, (_, i): Segment => [...at(i), ...at(i + 1)])
    for (const order of [pieces, pieces.toReversed(), pieces.map((_, i) => pieces[(i * 77) % 200])]) {
      const path = strokes(order, same, same, 6)
      expect(path.match(/M/g)).toHaveLength(1)
      expect(printed(path).reduce((sum, [x1, y1, x2, y2]) => sum + Math.hypot(x2 - x1, y2 - y1), 0)).toBeCloseTo(Math.hypot(80, 40), 0)
    }
  })
  it('labels a price at a small jump, but not where homes cost much more right after it', () => {
    const tax = draw(buyer({ annualIncome: 400_000, cash: 277_000 }), 'kings-county-ny')
    const { top, right } = edgeCrossings(tax.roof, 1_000_000, 20_000)
    const [richest, most] = [tax.domain.income[1], tax.domain.cash[1]]
    // Within 3 pixels of where it belongs. The price holds just under $1,000,000 for a while here, because of the tax above it.
    const [across, up] = [(3 * richest) / size.width, (3 * most) / size.height]
    expect(tax.finder(top! - across)(most).price).toBeLessThan(1_000_000)
    expect(tax.finder(top! + across)(most).price).toBeGreaterThanOrEqual(1_000_000)
    expect(tax.finder(richest)(right! - up).price).toBeLessThan(1_000_000)
    expect(tax.finder(richest)(right! + up).price).toBeGreaterThanOrEqual(1_000_000)
    // With $90,000 down, nothing below that is a price at all.
    const { roof } = draw(buyer({ down: { kind: 'dollars', value: 90_000 }, cash: 120_000 }), 'travis-county-tx')
    expect(edgeCrossings(roof, 50_000, 1_000)).toEqual({ top: null, right: null })
    expect(edgeCrossings(roof, 50_000).right).toBeGreaterThan(90_000)
  })
  it('never prints one label on another, on the lines of the buyer and the home, or on the pin', () => {
    let named = 0
    fc.assert(fc.property(who, fc.constantFrom('travis-county-tx', 'san-francisco-ca', 'miami-dade-county-fl'), between(0.4, 2), fc.boolean(), rooms, (s, id, ratio, narrow, room) => {
      const { finder, domain, roof, x, y } = draw(s, id, 1 / 500, room)
      const frame = { left: 50, top: 26, ...size }
      const price = finder(s.annualIncome)(s.cash).price
      const pin = { x: 50 + x(s.annualIncome), y: 26 + y(s.cash) }
      const levels = ticks(Math.max(finder(domain.income[1])(domain.cash[1]).price, 1), 8)
      const { prices, home, unnamedHome } = edgeLabels(roof, frame, { levels, price, homePrice: price * ratio, solid: reachLine(roof, price), dashed: reachLine(roof, price * ratio) }, pin, narrow)
      const box = (l: EdgeLabel, half = l.text.length * 3.2) => ({ tone: l.tone, x0: l.x - half, x1: l.x + half, y0: l.y - 5, y1: l.y + 5 })
      const all = [...prices.map((l) => box(l)), ...(home ? [box(home, 28)] : [])]
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `${id} ${JSON.stringify([a, b])}`).toBe(true)))
      for (const b of all) expect(b.x0 >= 50 && b.x1 <= 50 + size.width && b.y0 >= 26 && b.y1 <= 26 + size.height).toBe(true)
      const lines = [price, price * ratio].flatMap((p) => reachLine(roof, p)).flatMap(([x1, y1, x2, y2]) =>
        Array.from({ length: 41 }, (_, i) => [50 + x(x1 + ((x2 - x1) * i) / 40), 26 + y(y1 + ((y2 - y1) * i) / 40)]))
      for (const b of all) {
        const hit = lines.find(([px, py]) => px > b.x0 && px < b.x1 && py > b.y0 && py < b.y1)
        expect(hit, `${id} ${JSON.stringify(s)} ${ratio}`).toBeUndefined()
        expect(pin.x > b.x0 - 15 && pin.x < b.x1 + 15 && pin.y > b.y0 - 15 && pin.y < b.y1 + 15, 'on the pin').toBe(false)
        // Printed in one color, so it has to stand on one. A hairline behind it does no harm, a patch of 6 by 3 pixels would.
        const under = Array.from({ length: 11 }, (_, r) => Array.from({ length: Math.ceil(b.x1 - b.x0) }, (_, c) => planeAt(roof,
          ((b.x0 + c - 50) / size.width) * domain.income[1], ((26 + size.height - b.y0 - r) / size.height) * domain.cash[1])!.spot.decidedBy))
        // Whatever most of it stands on. A single pixel, even the middle one, may be the hairline.
        const tally = new Map<string, number>()
        for (const rule of under.flat()) tally.set(rule, (tally.get(rule) ?? 0) + 1)
        const [main] = [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))
        expect(b.tone.startsWith(main), `${id}: tinted ${b.tone}, but standing on ${main}`).toBe(true)
        const patch = under.some((row, r) => r > 1 && row.some((_, c) => c > 4 && [r, r - 1, r - 2].every((rr) => under[rr].slice(c - 5, c + 1).every((rule) => rule !== main))))
        expect(patch, `${id}: another color behind a label`).toBe(false)
      }
      if (home) named++
      // A dashed line without its name has to be explained below the chart instead.
      expect(unnamedHome).toBe(!home && reachLine(roof, price * ratio).length > 0)
    }), {
      ...runs(150),
      // Here the price jumps past the home's.
      examples: [[buyer({
        annualIncome: 60_001.33, monthlyDebts: 0, cash: 88_140.3, creditScore: 481, firstTimeBuyer: true, usdaArea: true, homeType: 'condo',
        debtLimitPercent: 45, reserveMonths: 8, ratePercent: 0.796, propertyTaxPercent: 0.054, insurancePerYear: 11_625,
      }), 'travis-county-tx', 0.4034832, false, 2.83862832]],
    })
    expect(named).toBeGreaterThan(8)
  })
  /** The straight pieces of a path, as it is printed. That is where specks are left out. */
  function printed(path: string) {
    return path.split('M').slice(1).flatMap((line) => {
      const points = line.split('L').map((p) => p.split(' ').map(Number))
      return points.slice(1).map(([x2, y2], i) => [...points[i], x2, y2])
    })
  }
  /** A made-up map in pixels: what decides, and the price, so many to the right and so many up. */
  const sketch = (at: (right: number, up: number) => Pick<Spot, 'decidedBy' | 'price'> & Partial<Spot>) =>
    buildRoof((right) => (up) => ({ parked: false, step: false, ltv: 0, program: null, key: JSON.stringify([at(right, up).decidedBy, at(right, up).parked]), ...at(right, up) }), { income: [0, size.width], cash: [0, size.height] }, { columns: 8, rows: 40, finest: 1 / 1000 })
  const frame = { left: 0, top: 0, ...size }
  const nowhere = { x: -99, y: -99 }

  it('prints no price over a band of another color, however thin', () => {
    // The price climbs by $1,000 a pixel. The band runs through the text, between its middle and its lower edge.
    const labels = (band: number) => {
      const roof = sketch((_, up) => ({ price: up * 1_000, decidedBy: up > 195 - band && up < 195 ? 'loanLimit' : up < 195 ? 'cash' : 'income' }))
      const plain = sketch((_, up) => ({ price: up * 1_000, decidedBy: 'cash' }))
      return edgeLabels(band ? roof : plain, frame, { levels: [200_000], price: 0, homePrice: null, solid: [], dashed: [] }, nowhere, false).prices.map((l) => l.text)
    }
    expect(labels(0)).toEqual(['$200k'])
    expect(labels(3)).toEqual([])
    // Its corners alone would not show this one.
    const inside = sketch((_, up) => ({ price: up * 1_000, decidedBy: up > 194 && up < 198 ? 'loanLimit' : 'cash' }))
    expect(edgeLabels(inside, frame, { levels: [200_000], price: 0, homePrice: null, solid: [], dashed: [] }, nowhere, false).prices).toEqual([])
  })
  it('prints no price under the pin', () => {
    const roof = sketch((_, up) => ({ price: up * 1_000, decidedBy: 'cash' }))
    const prices = (pin: { x: number; y: number }) => edgeLabels(roof, frame, { levels: [100_000, 300_000], price: 0, homePrice: null, solid: [], dashed: [] }, pin, false).prices
    const free = prices(nowhere)
    expect(free.map((l) => l.text)).toEqual(['$100k', '$300k'])
    for (const [i, { x, y }] of free.entries()) expect(prices({ x: x - 12, y: y + 8 }).map((l) => l.text)).toEqual([free[1 - i].text])
  })
  it('keeps names out of the margins where the prices go', () => {
    const roof = sketch((right, up) => ({ price: 1, decidedBy: right > size.width * 0.6 && up > size.height * 0.6 ? 'loanLimit' : 'cash' }))
    const label = { width: 90, height: 30 }
    const name = (margin: { top: number; right: number }) =>
      regionLabels(roof, size, () => label, { income: 0, cash: 0 }, [], () => margin).find((l) => l.decidedBy === 'loanLimit')!
    const space = ({ x, y }: { x: number; y: number }) => ({ right: size.width - x - label.width / 2, top: y - label.height / 2 })
    const [free, moved] = [name({ top: 0, right: 0 }), name({ top: 70, right: 60 })]
    // It would sit in both margins if it didn't know about them.
    expect(space(free).right).toBeLessThan(60)
    expect(space(free).top).toBeLessThan(70)
    expect(space(moved).right).toBeGreaterThanOrEqual(64)
    expect(space(moved).top).toBeGreaterThanOrEqual(74)
  })
  it('reaches a price that is short by a rounding error, but not one that is short by a cent', () => {
    // The price climbs up to here and holds.
    const holding = (price: number) => sketch((_, up) => (up < 200 ? { price: up * 900, decidedBy: 'cash' } : { price, decidedBy: 'down' }))
    const [near, short] = [holding(200_000 - 1e-7), holding(199_999.99)]
    const line = reachLine(near, 200_000)
    expect(line.reduce((sum, [x1, , x2]) => sum + Math.abs(x2 - x1), 0)).toBeCloseTo(size.width, 3)
    for (const [, y1, , y2] of line) for (const y of [y1, y2]) expect(Math.abs(y - 200)).toBeLessThan(0.2)
    expect(edgeCrossings(near, 200_000).right).toBeCloseTo(200, 0)
    expect(reachLine(short, 200_000)).toEqual([])
    expect(edgeCrossings(short, 200_000)).toEqual({ top: null, right: null })
  })
  it('says what a dashed line is below the chart when it never comes to an edge', () => {
    // A loan only lower incomes can have makes an island of higher prices.
    const roof = sketch((right, up) => (right > 100 && right < 200 && up > 100 && up < 200 ? { price: 300_000, decidedBy: 'income' } : { price: 100_000, decidedBy: 'cash' }))
    const lines = (homePrice: number) => ({ levels: [], price: 0, homePrice, solid: [], dashed: reachLine(roof, homePrice) })
    expect(edgeLabels(roof, frame, lines(200_000), nowhere, false)).toEqual({ prices: [], home: null, unnamedHome: true })
    // No line, nothing to explain.
    expect(edgeLabels(roof, frame, lines(400_000), nowhere, false).unnamedHome).toBe(false)
  })
  /** A made-up map cut into slices, with a piece of a red stripe in each: from where to where, how far up at both sides, and how tall. */
  const sliced = (pieces: [from: number, to: number, left: number, right: number, tall: number][]): Roof => {
    const patch = (x: Patch['x'], bottom: Patch['bottom'], top: Patch['top'], decidedBy: Spot['decidedBy'], ltv: number): Patch =>
      ({ x, bottom, top, priceBottom: [1, 1], priceTop: [1, 1], spot: { decidedBy, price: 1, parked: false, step: false, ltv, program: null, key: `${decidedBy} ${ltv}` } })
    const plain = (from: number, to: number) => [patch([from, to], [0, 0], [size.height, size.height], 'income', 0.9)]
    const red = pieces.map(([from, to, left, right, tall]) => [
      patch([from, to], [0, 0], [left, right], 'income', 0.9), patch([from, to], [left, right], [left + tall, right + tall], 'loanLimit', 0.9),
      patch([from, to], [left + tall, right + tall], [size.height, size.height], 'income', 0.7),
    ])
    return { domain: { income: [0, size.width], cash: [0, size.height] }, strips: [plain(0, pieces[0][0]), ...red, plain(pieces[pieces.length - 1][1], size.width)] }
  }
  it('paints a hairline whole or not at all, never as dashes', () => {
    /** Where the planes change from slice to slice, each slice has a straight piece of a steep stripe. This one rises 30 pixels a slice. */
    const stripe = (tall: number) => sliced(Array.from({ length: 10 }, (_, i) => [200 + 0.8 * i, 200.8 + 0.8 * i, 30 * (i + 1), 30 * (i + 1), tall]))
    const rules = (roof: Roof) => roof.strips.map((strip) => strip.map((p) => p.spot.decidedBy).join(' '))
    // Gaps of 15 pixels between the pieces: dashes.
    expect(rules(stripe(15)).filter((r) => r.includes('loanLimit'))).toHaveLength(10)
    const painted = withoutDashes(stripe(15), same, same)
    expect(rules(painted).filter((r) => r.includes('loanLimit'))).toEqual([])
    // Nothing moves, and each piece takes the color of what is under it.
    expect(painted.strips.map((strip) => strip.map(({ spot, ...rest }) => rest))).toEqual(stripe(15).strips.map((strip) => strip.map(({ spot, ...rest }) => rest)))
    expect(painted.strips[3].map((p) => p.spot.ltv)).toEqual([0.9, 0.9, 0.7])
    // Pieces that touch make a line, if it isn't thinner than the pen: 1.2 pixels here, and then 2.
    expect(rules(withoutDashes(stripe(45), same, same)).filter((r) => r.includes('loanLimit'))).toEqual([])
    expect(withoutDashes(stripe(75), same, same)).toEqual(stripe(75))
    // Where nothing can be bought, no color may say otherwise, however thin the gap.
    const empty = sketch((right, up) => (up < 200 && Math.abs(right - 200) < 0.6 ? { price: 0, decidedBy: 'nothing' } : right < 200 ? income : cash))
    expect(rules(empty).filter((r) => r.includes('nothing')).length).toBeGreaterThan(0)
    expect(withoutDashes(empty, same, same)).toEqual(empty)
  })
  it('judges a steep stripe as a whole, also where a line crosses it, and anything else piece by piece', () => {
    /** Which slices keep their red piece. */
    const kept = (pieces: Parameters<typeof sliced>[0]) => withoutDashes(sliced(pieces), same, same).strips.slice(1, -1).map((strip) => strip.some((p) => p.spot.decidedBy === 'loanLimit'))
    const steep = (upper: number, rise: number): Parameters<typeof sliced>[0] => Array.from({ length: 12 }, (_, i) => {
      // Six slices up to 220 pixels, with a stripe 0.9 wide. Another line crosses it for 4 pixels, and the rest is wider.
      const [low, tall] = i < 6 ? [36 * i, 40] : [224 + rise * (i - 6), upper]
      return [200 + 0.8 * i, 200.8 + 0.8 * i, low, low, tall]
    })
    // 1.55 pixels wide on average, and 1.2, though there the upper part alone has 1.6.
    expect(kept(steep(100, 22))).toEqual(Array(12).fill(true))
    expect(kept(steep(70, 28))).toEqual(Array(12).fill(false))
    // A flat line never falls into dashes, so it may be thin. A speck beside the end of one goes.
    expect(kept([[50, 350, 200, 200, 1.2]])).toEqual([true])
    expect(kept([[50, 200, 200, 200, 2.5], [200, 350, 200, 200, 2.5], [350, 360, 206, 206, 1]])).toEqual([true, true, false])
    // Twice as far up as to the right is not steep yet: 1.2 pixels wide, and every piece meets the next one.
    expect(kept(Array.from({ length: 20 }, (_, i) => [100 + 10 * i, 110 + 10 * i, 20 * i, 20 * (i + 1), 2.7]))).toEqual(Array(20).fill(true))
  })
  it('paints everything else on real maps as it is', () => {
    let [dashes, maps] = [0, 0]
    fc.assert(fc.property(who, fc.constantFrom('us', 'travis-county-tx', 'new-york-county-ny', 'district-of-columbia-dc'), rooms, (s, id, room) => {
      const { roof, x, y } = draw(s, id, 1 / 500, room)
      const painted = withoutDashes(roof, x, y)
      maps++
      expect(painted.strips.length).toBe(roof.strips.length)
      painted.strips.forEach((strip, i) => strip.forEach((p, k) => {
        const real = roof.strips[i][k]
        expect({ ...p, spot: null }).toEqual({ ...real, spot: null })
        if (p.spot === real.spot) return
        dashes++
        expect([p.spot.decidedBy, real.spot.decidedBy]).not.toContain('nothing')
        // It takes the color of a region in its own slice, not of another hairline.
        expect(p.spot.parked).toBe(false)
        expect(strip.some((q, n) => n !== k && q.spot === p.spot && roof.strips[i][n].spot === q.spot)).toBe(true)
      }))
    }), runs(40))
    expect(dashes / maps).toBeGreaterThan(1)
  })
  it('is on the page as it is described here: without dashes, and with one outline', () => {
    let [dashed, gaps, torn] = [0, 0, 0]
    for (const [s, id] of [
      [buyer(), 'kings-county-ny'], [buyer({ annualIncome: 350_000, cash: 220_000 }), 'travis-county-tx'], [buyer({ annualIncome: 62_000, cash: 14_000, firstTimeBuyer: true }), 'los-angeles-county-ca'],
      [buyer({ annualIncome: 150_000, cash: 90_000 }), 'miami-dade-county-fl'],
    ] as const) {
      const place = placeOf(getArea(id)!)
      const { price } = evaluate(s, place, RATES).best!.solution
      const html = renderToStaticMarkup(createElement(RoofChart, { scenario: s, place, rates: RATES, price, onMove: () => {} }))
      // How large it is drawn before the page knows how much room there is: 680 pixels, less what the views at its side take.
      const [left, top, width, height] = [50, 26, 478, 440]
      const [most, saved] = [axisMax(s.annualIncome, 1.75, 60_000), axisMax(s.cash, 2, 40_000)]
      const [x, y] = [linear(0, most, left, left + width), linear(0, saved, top + height, top)]
      const roof = buildRoof(spotFinder(s, place, RATES), { income: [0, most], cash: [0, saved] }, { columns: 8, rows: 40, finest: 1 / 1000, stops: incomeCeilings(s, place).map((c) => c.line) })
      const shown = [...html.matchAll(/<path d="([^"]*)" class="tone-([^"]+)"/g)].map(([, d, tone]) => [tone, d])
      const painted = planePaths(withoutDashes(roof, x, y), x, y)
      expect(shown).toEqual(painted)
      const line = strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y))
      expect(html).toContain(`d="${line}"`)
      if (JSON.stringify(painted) !== JSON.stringify(planePaths(roof, x, y))) dashed++
      if (strokes(folds(roof, x, y), x, y, 6) !== strokes(folds(roof, x, y), x, y)) gaps++
      if (line !== strokes(folds(roof, x, y), x, y, 6)) torn++
    }
    // There was something to leave out in at least two of them, a gap to close in one, and a line to carry on in another.
    expect(dashed).toBeGreaterThanOrEqual(2)
    expect(gaps).toBeGreaterThanOrEqual(1)
    expect(torn).toBeGreaterThanOrEqual(1)
  })
  it('leaves no bits of a flat line between the letters printed on it', () => {
    let [prices, names, steep] = [0, 0, 0]
    for (const [s, id] of [
      [buyer({ annualIncome: 350_000, cash: 220_000 }), 'los-angeles-county-ca'], [buyer({ annualIncome: 350_000, cash: 220_000 }), 'travis-county-tx'], [buyer(), 'kings-county-ny'],
    ] as const) {
      const place = placeOf(getArea(id)!)
      const { price } = evaluate(s, place, RATES).best!.solution
      const html = renderToStaticMarkup(createElement(RoofChart, { scenario: s, place, rates: RATES, price, onMove: () => {} }))
      for (const [, rect, attributes, tone, text] of html.matchAll(/(<rect [^>]*><\/rect>)?<text ([^>]*label-on-([^" ]+)[^>]*)>([^<]*)<\/text>/g)) {
        // There the lines cross the words from top to bottom, and the plane has several shades.
        if (tone.startsWith('income')) { steep++; expect(rect).toBeUndefined(); continue }
        const read = (from: string, name: string) => Number(new RegExp(`(?:^| )${name}="([^"]*)"`).exec(from)?.[1] ?? 0)
        const [x, y, width, height, baseline] = [read(rect, 'x'), read(rect, 'y'), read(rect, 'width'), read(rect, 'height'), read(attributes, 'y')]
        expect(rect, text).toContain(`class="tone-${tone}"`)
        expect(x + width / 2, text).toBeCloseTo(read(attributes, 'x'), 6)
        // As wide as the words, where a character takes 6 pixels or more, and from their top to below the baseline.
        expect(width, text).toBeGreaterThan(text.length * 6)
        expect(y, text).toBeLessThan(baseline - 8)
        expect(y + height, text).toBeGreaterThan(baseline)
        if (text.startsWith('$')) prices++
        else names++
      }
    }
    expect(prices).toBeGreaterThan(8)
    expect(names).toBeGreaterThan(5)
    expect(steep).toBeGreaterThan(5)
  })
  it('draws one line between two regions, and none along a stripe that lines on both sides would hide', () => {
    let [borders, stripes, tips, steps] = [0, 0, 0, 0]
    const check = (s: Scenario, id: string, room: number | 'page') => {
      let twice: string[] = []
      const { roof, x, y, domain } = draw(s, id, 1 / 1000, room)
      const [income, cash] = [domain.income[1] / size.width, domain.cash[1] / size.height]
      /** The rule at every pixel. A seam, "holding at 20% down" for example, is nearly always a line already, and is left out: null. */
      const rules = Array.from({ length: size.height }, (): (string | null)[] => [])
      const seams: [row: number, col: number, rule: string][] = []
      for (let col = 0; col < size.width; col++) {
        const strip = roof.strips.find(([p]) => p.x[1] > (col + 0.5) * income)!
        const [from, to] = strip[0].x
        const at = ([a, b]: [number, number]) => a + (((col + 0.5) * income - from) / (to - from)) * (b - a)
        for (const { spot, bottom, top } of strip) {
          for (let row = Math.ceil(size.height - 0.5 - at(top) / cash); row <= size.height - 0.5 - at(bottom) / cash; row++) {
            if (row < 0 || row >= size.height) continue
            rules[row][col] = spot.parked ? null : spot.decidedBy
            if (spot.parked) seams.push([row, col, spot.decidedBy])
          }
        }
      }
      // Some are as wide as a region. Then they count as one, and in between nobody can say.
      const wide = seams.map(([row, col, rule]) => {
        const run = (down: number, right: number) => {
          let n = 1
          for (const side of [-1, 1]) for (let i = side; n < 60 && rules[row + i * down]?.[col + i * right] === null; i += side) n++
          return n
        }
        const [up, along] = [run(1, 0), run(0, 1)]
        const width = (up * along) / Math.hypot(up, along)
        return [row, col, width > 1.5 * NARROW ? rule : width > 0.7 * NARROW ? 'unclear' : null] as const
      })
      for (const [row, col, rule] of wide) rules[row][col] = rule
      /** The one rule for as far around as an outline needs, whatever seams run through. */
      const around = (col: number, row: number) => {
        let rule: string | null = null
        for (let dy = -NARROW; dy <= NARROW; dy++) {
          for (let dx = -NARROW; dx <= NARROW; dx++) {
            const here = dx * dx + dy * dy > NARROW * NARROW ? null : rules[row + dy][col + dx]
            if (here === 'unclear' || (here && rule && here !== rule)) return null
            rule = here ?? rule
          }
        }
        return rule
      }
      const lines = printed(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))
      /** How often an outline crosses the way from one point straight to another. */
      const crossings = (fixed: 0 | 1, at: number, from: number, to: number) => lines.filter((line) => {
        const [p, q] = [line[fixed], line[fixed + 2]]
        if (p > at === q > at) return false
        const along = line[1 - fixed] + ((at - p) / (q - p)) * (line[3 - fixed] - line[1 - fixed])
        return along > from && along < to
      }).length
      const apart = 2 * NARROW + 4
      for (const fixed of [0, 1] as const) {
        const [across, long] = fixed ? [size.height, size.width] : [size.width, size.height]
        for (let at = NARROW + 1; at < across - NARROW - 1; at += 4) {
          for (let from = NARROW + 1; from + apart < long - NARROW - 1; from += 4) {
            const [a, b] = fixed ? [around(from, at), around(from + apart, at)] : [around(at, from), around(at, from + apart)]
            if (!a || !b || a === 'nothing' || b === 'nothing') continue
            const between = Array.from({ length: apart }, (_, i) => (fixed ? rules[at][from + i] : rules[from + i][at]))
            const found = crossings(fixed, at + 0.5123, from + 0.5, from + apart + 0.5)
            const where = `${id}, ${JSON.stringify(s)}: ${a} to ${b}, ${fixed ? `right ${from}, down ${at}` : `right ${at}, down ${from}`}, ${apart} px ${fixed ? 'to the right' : 'down'}`
            // A line that steps aside right here is crossed twice.
            if (a !== b) { borders++; if (found % 2 === 0) twice.push(where); if (found > 1) tips++ }
            else if (between.some((rule) => rule === 'unclear')) continue
            else if (between.some((rule) => rule && rule !== a)) { stripes++; if (found) tips++ }
            else expect(found, where).toBe(0)
          }
        }
      }
      // A gap or a second line goes on for a while. A step is at one place, or at two where it goes across and up.
      expect(twice.length, twice[0]).toBeLessThan(3)
      steps += twice.length
    }
    fc.assert(fc.property(who, fc.constantFrom('us', 'travis-county-tx', 'san-francisco-ca', 'new-york-county-ny', 'district-of-columbia-dc'), rooms, (s, id, room) => check(s, id, room)), {
      ...runs(20),
      examples: [
        // A steep band where the loan limit decides runs up through both of these.
        [buyer({ annualIncome: 2_400_000, cash: 9_000_000, monthlyDebts: 0 }), 'new-york-county-ny', 1.8],
        [buyer({ annualIncome: 300_000, cash: 400_000, monthlyDebts: 0 }), 'san-francisco-ca', 1.8],
        // Holding at nothing down is a whole region here, straight beside another.
        [buyer({ annualIncome: 858_000, cash: 33_600, monthlyDebts: 0, creditScore: 704, firstTimeBuyer: true, va: 'exempt', reserveMonths: 3, termYears: 20, down: { kind: 'percent', value: 0 }, ratePercent: 0.5 }), 'district-of-columbia-dc', 1.12],
        // Along the border between income and cash runs a thin stripe of each.
        ...['miami-dade-county-fl', 'los-angeles-county-ca', 'cook-county-il', 'district-of-columbia-dc'].map((id): [Scenario, string, number] =>
          [buyer({ annualIncome: 62_000, cash: 14_000, firstTimeBuyer: true }), id, 1.8]),
        [buyer({ annualIncome: 350_000, cash: 220_000 }), 'los-angeles-county-ca', 1.8],
        [buyer({ annualIncome: 100_000, cash: 30_000, usdaArea: true }), 'travis-county-tx', 1.8],
      ],
    })
    expect(borders).toBeGreaterThan(400)
    expect(stripes).toBeGreaterThan(60)
    // Each of these once had gaps in its outline, or a stretch with two lines: thin stripes run up along a steep border here.
    for (const [change, id] of [
      [{ annualIncome: 137_000, monthlyDebts: 1_050, cash: 118_000, creditScore: 680, homeType: 'townhouse', debtLimitPercent: 43, reserveMonths: 0, termYears: 15 }, 'denver-co'],
      [{ annualIncome: 195_000, monthlyDebts: 1_800, cash: 200_000, creditScore: 640, firstTimeBuyer: true, homeType: 'condo', reserveMonths: 0 }, 'denver-co'],
      [{ annualIncome: 363_000, monthlyDebts: 1_750, cash: 269_000, creditScore: 650, usdaArea: true, debtLimitPercent: 50 }, 'new-york-county-ny'],
      [{ annualIncome: 351_000, monthlyDebts: 1_450, cash: 26_000, creditScore: 750, firstTimeBuyer: true, debtLimitPercent: 43, ratePercent: 6.75 }, 'los-angeles-county-ca'],
      [{ annualIncome: 393_000, monthlyDebts: 1_600, cash: 12_000, creditScore: 760, firstTimeBuyer: true, homeType: 'townhouse', reserveMonths: 2 }, 'baltimore-city-md'],
      [{ annualIncome: 272_000, monthlyDebts: 2_300, cash: 12_000, creditScore: 770, homeType: 'condo', debtLimitPercent: 43, reserveMonths: 0 }, 'district-of-columbia-dc'],
      [{ annualIncome: 372_000, monthlyDebts: 2_000, cash: 148_000, creditScore: 770, firstTimeBuyer: true, homeType: 'condo', debtLimitPercent: 43, reserveMonths: 2, termYears: 15 }, 'san-francisco-ca'],
      [{ annualIncome: 379_000, monthlyDebts: 1_350, cash: 53_000, creditScore: 720, homeType: 'condo', debtLimitPercent: 45, termYears: 15 }, 'philadelphia-pa'],
      [{ annualIncome: 236_000, monthlyDebts: 850, cash: 264_000, creditScore: 650, debtLimitPercent: 50 }, 'denver-co'],
      [{ annualIncome: 377_000, monthlyDebts: 150, cash: 50_000, creditScore: 800, firstTimeBuyer: true, va: 'first', homeType: 'condo', debtLimitPercent: 43 }, 'new-york-county-ny'],
    ] as [Partial<Scenario>, string][]) check(buyer(change), id, 'page')
    // A region that comes to a point has lines on both sides, up to the tip.
    expect(tips / (borders + stripes)).toBeLessThan(0.02)
    expect(steps / borders).toBeLessThan(0.001)
  })
  /** Where an outline stops in the open, with how far it is from there to the next line. It may end at the frame, or where no loan works. */
  const looseEnds = ({ roof, x, y, domain }: ReturnType<typeof draw>, carriedOn = true) => {
    const lines = strokes(folds(roof, x, y), x, y, 6, carriedOn ? mayEnd(roof, x, y) : undefined).split('M').slice(1).map((line) => line.split('L').map((p) => p.split(' ').map(Number)))
    /** Every pixel or so along each line. */
    const dots = lines.map((line) => line.slice(1).flatMap(([a, b], i) => {
      const [from, down] = line[i]
      const steps = Math.ceil(Math.hypot(a - from, b - down)) || 1
      return Array.from({ length: steps + 1 }, (_, k) => [from + ((a - from) * k) / steps, down + ((b - down) * k) / steps])
    }))
    const works = (a: number, b: number) => planeAt(roof, (a / size.width) * domain.income[1], (1 - b / size.height) * domain.cash[1])!.spot.decidedBy !== 'nothing'
    return lines.flatMap((line, own) => [line[0], line[line.length - 1]].flatMap(([a, b]) => {
      if (!(a > 8 && b > 8 && a < size.width - 8 && b < size.height - 8 && [-8, 0, 8].every((i) => [-8, 0, 8].every((j) => works(a + i, b + j))))) return []
      // On the line itself, only where it comes back around.
      const last = a === line[0][0] && b === line[0][1] ? 0 : dots[own].length - 1
      const far = Math.min(...dots.flatMap((other, n) => other.flatMap(([c, d], k) => (n === own && Math.abs(k - last) < 40 ? [] : [Math.hypot(a - c, b - d)]))))
      return far < 4 ? [] : [[a, b, far]]
    }))
  }
  it('has no loose ends beside the thin stripes along a steep border', () => {
    // A line may end at the frame, or where no loan works. Red stripes stand upright: taken for sloping ones, they had ticks of outline
    // beside them. The others only slope: taken for upright ones, they left the line in pieces. In the last two, a red stripe ends in a thin
    // peak, and the line goes up one side of it and down the other.
    for (const [change, id] of [
      [{ annualIncome: 300_000, monthlyDebts: 0, cash: 93_000 }, 'denver-co'],
      [{ annualIncome: 304_000, monthlyDebts: 500, cash: 35_000, creditScore: 790, debtLimitPercent: 45, reserveMonths: 6 }, 'philadelphia-pa'],
      [{ annualIncome: 290_000, monthlyDebts: 1_000, cash: 212_000, creditScore: 700 }, 'philadelphia-pa'],
      [{ annualIncome: 351_000, monthlyDebts: 1_450, cash: 26_000, creditScore: 750, firstTimeBuyer: true, debtLimitPercent: 43, ratePercent: 6.75 }, 'los-angeles-county-ca'],
      [{ annualIncome: 300_000, monthlyDebts: 0, cash: 178_000, creditScore: 770 }, 'king-county-wa'],
      [{ annualIncome: 325_000, monthlyDebts: 300, cash: 173_000, creditScore: 730 }, 'bergen-county-nj'],
    ] as [Partial<Scenario>, string][]) {
      expect(looseEnds(draw(buyer(change), id, 1 / 1000, 'page')), id).toEqual([])
    }
  })
  it('carries a line on to the next one where it would stop a few pixels short of it', () => {
    // That is where a region gets too narrow for an outline. It looked torn there for 2 to 3 random buyers in 10.
    let [maps, torn, short, open] = [0, 0, 0, 0]
    const ids = ['travis-county-tx', 'denver-co', 'philadelphia-pa', 'los-angeles-county-ca', 'baltimore-city-md', 'miami-dade-county-fl', 'boise-id', 'cook-county-il']
    fc.assert(fc.property(fc.constantFrom(...ids), fc.integer({ min: 40, max: 380 }), fc.integer({ min: 0, max: 25 }), fc.integer({ min: 10, max: 260 }), fc.integer({ min: 62, max: 80 }), (id, income, debts, cash, score) => {
      const map = draw(buyer({ annualIncome: income * 1_000, monthlyDebts: debts * 100, cash: cash * 1_000, creditScore: score * 10 }), id, 1 / 500, 'page')
      maps++
      if (looseEnds(map, false).some(([, , far]) => far < 13)) torn++
      // What still ends in the open is far from the next line, as a rule: a thin band of color takes over there.
      const left = looseEnds(map)
      if (left.length) open++
      if (left.some(([, , far]) => far < 13)) short++
    }), runs(240))
    expect(torn / maps, `${torn} of ${maps}`).toBeGreaterThan(0.05)
    // Now and then one stays short of the next: the best way on would lead back over its own tip, or right through a region. That is 2% of maps.
    // With this many maps and this limit, chance alone breaks it for fewer than one seed in 10,000. With 80 maps and 5% it was one in 10.
    expect(short / maps, `${short} of ${maps}`).toBeLessThan(0.07)
    expect(open / maps, `${open} of ${maps}`).toBeLessThan(0.12)
  })
  it('carries it on by a few pixels only, and never back the way it came', () => {
    let added = 0
    for (const [id, who] of [
      ['travis-county-tx', { annualIncome: 151_000, monthlyDebts: 900, cash: 114_000, creditScore: 630 }], ['philadelphia-pa', { annualIncome: 290_000, monthlyDebts: 1_000, cash: 212_000, creditScore: 700 }],
      ['los-angeles-county-ca', { annualIncome: 186_000, monthlyDebts: 0, cash: 74_000, creditScore: 800 }], ['baltimore-city-md', { annualIncome: 180_000, monthlyDebts: 2_100, cash: 255_000, creditScore: 790 }],
      ['boise-id', { annualIncome: 322_000, monthlyDebts: 1_500, cash: 199_000, creditScore: 650 }], ['baltimore-city-md', { annualIncome: 284_000, monthlyDebts: 400, cash: 114_000, creditScore: 760 }],
      ['boise-id', { annualIncome: 346_000, monthlyDebts: 400, cash: 218_000, creditScore: 630 }], ['philadelphia-pa', { annualIncome: 90_000, monthlyDebts: 0, cash: 192_000, creditScore: 660 }],
    ] as [string, Partial<Scenario>][]) {
      const { roof, x, y, domain } = draw(buyer(who), id, 1 / 1000, 'page')
      const rule = (a: number, b: number) => planeAt(roof, (a / size.width) * domain.income[1], (1 - b / size.height) * domain.cash[1])?.spot.decidedBy
      const drawn = (path: string) => path.split('M').slice(1).map((line) => line.split('L').map((p) => p.split(' ').map(Number)))
      const [before, after] = [drawn(strokes(folds(roof, x, y), x, y, 6)), drawn(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))]
      after.forEach((line, i) => {
        for (const [now, was] of [[line, before[i]], [[...line].reverse(), [...before[i]].reverse()]]) {
          const [end, tip] = [was[was.length - 1], now[now.length - 1]]
          const far = Math.hypot(tip[0] - end[0], tip[1] - end[1])
          if (far < 0.3) continue
          added++
          expect(far, id).toBeLessThan(1.5 * NARROW + 0.5)
          // Nor right through a region: halfway there, a border is close by.
          const halfway = Array.from({ length: 8 }, (_, turn) => rule((end[0] + tip[0]) / 2 + Math.cos((turn * Math.PI) / 4) * (NARROW / 2), (end[1] + tip[1]) / 2 + Math.sin((turn * Math.PI) / 4) * (NARROW / 2)))
          expect(new Set(halfway).size, `${id}: rules halfway`).toBeGreaterThan(1)
          let [k, gone] = [was.length - 1, 0]
          for (; k > 0 && gone < 4; k--) gone += Math.hypot(was[k][0] - was[k - 1][0], was[k][1] - was[k - 1][1])
          const came = [end[0] - was[k][0], end[1] - was[k][1]]
          expect((came[0] * (tip[0] - end[0]) + came[1] * (tip[1] - end[1])) / (Math.hypot(...came) * far), `${id}: how far ahead`).toBeGreaterThan(-0.6)
        }
      })
    }
    expect(added).toBeGreaterThan(3)
  })
  it('leads no line back across the region that it goes around', () => {
    // The loan limit decides in an L at the right edge of these maps, and one line goes around all of it. Its end was carried on right across.
    for (const [id, creditScore, width, height, finest] of [
      ['cook-county-il', 670, 316, 272, 500], ['harris-county-tx', 670, 316, 272, 500], ['harris-county-tx', 680, 527.6, 485, 1000], ['tarrant-county-tx', 680, 527.6, 485, 1000],
    ] as const) {
      const [s, place] = [buyer({ creditScore }), placeOf(getArea(id)!)]
      const roof = buildRoof(spotFinder(s, place, RATES), { income: [0, 200_000], cash: [0, 150_000] }, { columns: 8, rows: 40, finest: 1 / finest, stops: incomeCeilings(s, place).map((c) => c.line) })
      const [x, y] = [linear(0, 200_000, 0, width), linear(0, 150_000, height, 0)]
      const red = (px: number, py: number) => planeAt(roof, (px / width) * 200_000, (1 - py / height) * 150_000)?.spot.decidedBy === 'loanLimit'
      const lines = printed(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))
      let probes = 0
      // Straight down through the L, wherever it is red for 24 pixels with 3 more on both sides.
      for (let px = width * 0.8; px < width - 4; px++) for (let py = 4; py < height - 28; py += 4) {
        if (!Array.from({ length: 25 }, (_, i) => py + i).every((at) => red(px, at) && red(px - 3, at) && red(px + 3, at))) continue
        probes++
        const over = lines.filter(([x1, y1, x2, y2]) => {
          const at = y1 + ((px - x1) / (x2 - x1)) * (y2 - y1)
          return x1 > px !== x2 > px && at > py && at < py + 24
        })
        expect(over, `${id}, ${creditScore}: down from ${px.toFixed(1)}, ${py}`).toEqual([])
      }
      expect(probes, id).toBeGreaterThan(5)
    }
  })
  /** The outline of a made-up map as the page prints it, in pixels to the right and up. */
  const outline = (roof: Roof) => printed(strokes(folds(roof, linear(0, size.width, 0, size.width), linear(0, size.height, size.height, 0)), same, same, 6))
  const across = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 2) }, (_, i) => from + 2 * i + 1)
  const [income, cash, limit] = (['income', 'cash', 'loanLimit'] as const).map((decidedBy) => ({ price: 1, decidedBy }))
  const seam = { ...cash, parked: true }

  it('judges a region as a whole: one that seams run through, a wide seam, and one that is mostly too thin', () => {
    /** The share of the way from one side to the other that has an outline at this height, or from bottom to top at this place. */
    const level = (drawn: number[][], up: number) => across(0, size.width).filter((right) => drawn.some(([x1, y1, x2, y2]) => Math.abs(y1 - up) < 1.5 && Math.abs(y2 - up) < 1.5 && Math.min(x1, x2) <= right && Math.max(x1, x2) >= right)).length / across(0, size.width).length
    const upright = (drawn: number[][], right: number) => across(0, size.height).filter((up) => drawn.some(([x1, y1, x2, y2]) => Math.abs(x1 - right) < 1.5 && Math.abs(x2 - right) < 1.5 && Math.min(y1, y2) <= up && Math.max(y1, y2) >= up)).length / across(0, size.height).length
    // A band 10 pixels tall. Between two seams it is only 14 wide, but it goes on behind them.
    const crossed = outline(sketch((right, up) => (right % 16 < 2 ? seam : up < 100 ? cash : up < 110 ? limit : income)))
    expect([level(crossed, 100), level(crossed, 110)].map((part) => part > 0.95)).toEqual([true, true])
    // Holding at 20% down is nearly always a hairline. This one is a region of 40 pixels, and the other one is not.
    const [plane, hairline] = [40, 5].map((wide) => outline(sketch((right) => (right > 200 && right < 200 + wide ? seam : income))))
    expect([upright(plane, 200), upright(plane, 240)].map((part) => part > 0.95)).toEqual([true, true])
    expect(hairline).toEqual([])
    // Four pixels tall, and more in one place. The band is the border itself, and an outline there alone would say that something else begins.
    const [swollen, tall] = [104, 114].map((usual) => outline(sketch((right, up) => (up < 100 ? cash : up < (right > 200 && right < 250 ? 114 : usual) ? limit : income))))
    expect(swollen).toEqual([])
    expect([level(tall, 100), level(tall, 114)].map((part) => part > 0.95)).toEqual([true, true])
    // Where the down payment decides, a line too thin to see parts nothing. One of 20 pixels is a region like any other.
    const plain = outline(sketch((_, up) => (up > 100 && up < 120 ? { ...cash, decidedBy: 'down' } : cash)))
    expect([level(plain, 100), level(plain, 120)].map((part) => part > 0.95)).toEqual([true, true])
  })
  it('outlines a region without a break where a line too thin for an outline touches it', () => {
    // A line through the left region ends at an upright border.
    for (const line of [limit, seam]) {
      const drawn = outline(sketch((right, up) => (right > 200 ? cash : up > 100 && up < 103 ? line : income)))
      const bare = across(0, size.height).filter((up) => !drawn.some(([x1, y1, x2, y2]) => Math.abs((x1 + x2) / 2 - 200) < 1.5 && Math.min(y1, y2) <= up && Math.max(y1, y2) >= up))
      expect(bare, line === seam ? 'a seam' : 'a thin band').toEqual([])
    }

    // A slanted ridge, with cash below it and income above.
    const ridge = (right: number) => right * 0.6
    /** Put together by hand, from slices as wide as in real maps. Samples would miss parts of a line this thin. */
    const alongTheRidge = (): Roof => {
      const edges = [0, 16, 32, 32.4, 32.8, 33.2, 48, 80, 80.4, 80.8, 96, 160, 224, 224.4, 240, 320, 400, size.width]
      const tops = [ridge, (right: number) => ridge(right) + 3, (right: number) => ridge(right) + 4, () => size.height]
      return {
        domain: { income: [0, size.width], cash: [0, size.height] },
        strips: edges.slice(1).map((to, i) => [cash, income, cash, income].map(({ decidedBy }, k) => {
          const x: [number, number] = [edges[i], to]
          return {
            x, bottom: [k ? tops[k - 1](x[0]) : 0, k ? tops[k - 1](x[1]) : 0], top: [tops[k](x[0]), tops[k](x[1])], priceBottom: [1, 1], priceTop: [1, 1],
            spot: { decidedBy, price: 1, parked: false, step: false, ltv: 0, program: null, key: `${k}` },
          }
        })),
      }
    }
    const maps = {
      'nothing else': sketch((right, up) => (up < ridge(right) ? cash : income)),
      'a hairline across the lower region': sketch((right, up) => (up > ridge(right) ? income : up > 80 && up < 81 ? limit : cash)),
      'a hairline just above the ridge': alongTheRidge(),
      'a seam that rises from the ridge': sketch((right, up) => (up < ridge(right) ? cash : Math.abs(right - 150 - (up - ridge(150)) / 3) < 1.2 ? seam : income)),
      'a wider one': sketch((right, up) => (up < ridge(right) ? cash : Math.abs(right - 150 - (up - ridge(150)) / 3) < 3 ? seam : income)),
    }
    for (const [what, roof] of Object.entries(maps)) {
      const drawn = outline(roof)
      const bare = across(4, size.width - 4).filter((right) => !drawn.some(([x1, y1, x2, y2]) => Math.min(x1, x2) <= right && Math.max(x1, x2) >= right && Math.abs((y1 + y2) / 2 - ridge((x1 + x2) / 2)) < 2))
      expect(bare, `${what}: no outline at`).toEqual([])
      // And nothing sticks out of it.
      const away = drawn.filter(([x1, y1, x2, y2]) => Math.abs(y1 - ridge(x1)) > 3 || Math.abs(y2 - ridge(x2)) > 3)
      expect(away, `${what}: outline away from the ridge`).toEqual([])
    }
  })
  it('takes an upright stripe of a third color for the border itself, but not one too thin to see', () => {
    /** Income on the left, cash on the right, and the loan limit in between, in slices of these widths. */
    const map = (slices: number[]): Roof => {
      const edges = slices.reduce((all, wide) => [...all, all[all.length - 1] + wide], [200])
      const strips = [0, ...edges, size.width]
      return {
        domain: { income: [0, size.width], cash: [0, size.height] },
        strips: strips.slice(1).map((to, i) => {
          const { decidedBy } = i === 0 ? income : i === strips.length - 2 ? cash : limit
          return [{
            x: [strips[i], to], bottom: [0, 0], top: [size.height, size.height], priceBottom: [1, 1], priceTop: [1, 1],
            spot: { decidedBy, price: 1, parked: false, step: false, ltv: 0, program: null, key: decidedBy },
          }]
        }),
      }
    }
    const lines = (slices: number[]) => {
      const drawn = outline(map(slices))
      return across(0, size.height).map((up) => drawn.filter(([, y1, , y2]) => Math.min(y1, y2) <= up && Math.max(y1, y2) >= up).length)
    }
    const all = (n: number) => across(0, size.height).map(() => n)
    // Three pixels of red are the border. Real maps have slices half a pixel wide there, and each of those alone looked too thin, so a line ran along it.
    for (const slices of [[3], [1.5, 1.5], Array(6).fill(0.5), [0.5, 2.5], [2.5, 0.5]]) expect(lines(slices), `slices of ${slices} px`).toEqual(all(0))
    // Nobody sees this one, so without a line the two regions would have no border.
    for (const slices of [[0.6], [0.3, 0.3]]) expect(lines(slices), `slices of ${slices} px`).toEqual(all(1))
  })
  it('leaves out what is smaller than the pen: slivers, spurs and crumbs', () => {
    const line: Segment[] = [[0, 100, 100, 100], [100, 100, 200, 100]]
    const alone = strokes(line, same, same)
    const loop = (tall: number): Segment[] => [[300, 0, 400, 0], [400, 0, 400, tall], [400, tall, 300, tall], [300, tall, 300, 0]]
    expect(strokes([...line, ...loop(2)], same, same)).toBe(alone)
    expect(printed(strokes([...line, ...loop(12)], same, same)).length).toBeGreaterThanOrEqual(5)
    // Up and down again, next to itself. Wider apart, or a bit wider and tall, that is a part of a region.
    const turn = (wide: number, tall: number): Segment[] => {
      const [far, top] = [100 + wide, 100 - tall]
      return [[0, 100, 100, 100], [100, 100, 100, top], [100, top, far, top], [far, top, far, 100], [far, 100, 200, 100]]
    }
    const highest = (path: string) => Math.min(...printed(path).flatMap(([, y1, , y2]) => [y1, y2]))
    expect([1, 2.5, 4, 12].map((wide) => highest(strokes(turn(wide, 40), same, same)))).toEqual([100, 60, 60, 60])
    expect([0.5, 2.5, 6].map((wide) => highest(strokes(turn(wide, 9), same, same)))).toEqual([100, 100, 91])
    expect(highest(strokes(turn(0.4, 1.3), same, same))).toBe(100)
    // A slim point stays: there the line goes back instead of on.
    const point: Segment[] = [[0, 100, 100, 100], [100, 100, 108, 101.5], [108, 101.5, 100, 103], [100, 103, 0, 103]]
    expect(Math.max(...printed(strokes(point, same, same)).flatMap(([x1, , x2]) => [x1, x2]))).toBe(108)
    // The same where two lines almost meet and are joined.
    const [there, back]: Segment[][] = [[[0, 100, 100, 100], [100, 100, 100, 60]], [[101.5, 60, 101.5, 100], [101.5, 100, 200, 100]]]
    expect(highest(strokes([...there, ...back], same, same, 4))).toBe(100)
    // Six pixels are a crumb beside a longer line, and the line itself when there is nothing else.
    const crumb: Segment = [300, 50, 306, 50]
    expect(strokes([...line, crumb], same, same)).toBe(alone)
    expect(strokes([crumb], same, same)).not.toBe('')
  })
  it('joins lines whose ends all but meet, whichever way each was drawn, and leaves real gaps open', () => {
    const flip = ([a, b, c, d]: Segment): Segment => [c, d, a, b]
    const length = (path: string) => printed(path).reduce((sum, [x1, y1, x2, y2]) => sum + Math.hypot(x2 - x1, y2 - y1), 0)
    const lines = (path: string) => path.split('M').length - 1
    const [one, two, three]: Segment[] = [[0, 0, 40, 0], [43, 0, 90, 0], [90, 3, 90, 50]]
    for (const a of [one, flip(one)]) for (const b of [two, flip(two)]) for (const c of [three, flip(three)]) {
      for (const order of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
        const path = strokes(order, same, same, 4)
        expect(lines(path), JSON.stringify(order)).toBe(1)
        // 90 pixels across and 50 up: nothing is drawn twice.
        expect(length(path), JSON.stringify(order)).toBeCloseTo(140, 1)
        expect(lines(strokes(order, same, same, 2)), JSON.stringify(order)).toBe(3)
      }
    }
    // Slices meet to within a fraction of a pixel. That is no gap.
    expect(lines(strokes([[0, 0, 50, 0], [50.3, 0.2, 100, 0]], same, same))).toBe(1)
    // Both ends of a short piece are close enough. It is joined by the closer one, whichever way it was drawn.
    for (const piece of [[92, 0, 96, 0], [96, 0, 92, 0]] as Segment[]) for (const order of [[[0, 0, 90, 0], piece], [piece, [90, 0, 0, 0]]] as Segment[][]) {
      expect(length(strokes(order, same, same, 6)), JSON.stringify(order)).toBeCloseTo(96, 1)
    }
  })
  it('outlines a thin arm of a region on both sides or not at all', () => {
    // The loan limit decides in a slim, almost upright arm on each of these maps, 2 to 8 pixels wide.
    const condo = [buyer({ annualIncome: 180_000, cash: 60_000, creditScore: 700, homeType: 'condo', hoaPerMonth: 400 }), 'miami-dade-county-fl', 400_000] as const
    const house = [buyer({ creditScore: 700 }), 'travis-county-tx', 200_000] as const
    const seen = ([[condo, 560, 500], [condo, 480, 442], [condo, 450, 390], [house, 900, 800], [house, 560, 500], [house, 450, 390], [house, 282, 242]] as const).map(([[s, id, most], width, height]) => {
      const roof = buildRoof(spotFinder(s, placeOf(getArea(id)!), RATES), { income: [0, most], cash: [0, 150_000] }, { columns: 8, rows: 40, finest: 1 / 1000 })
      const [x, y] = [linear(0, most, 0, width), linear(0, 150_000, height, 0)]
      const drawn = printed(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))
      const widths: [width: number, lines: number][] = []
      // From the bottom to the top: how many lines run along the arm?
      const lines = Array.from({ length: 150 }, (_, i) => (i + 0.5) * 1_000).map((c) => {
        const inside = roof.strips.map((strip) => strip.find((p) => c >= p.bottom[0] && c < p.top[0])?.spot.decidedBy === 'loanLimit')
        const [first, end] = [inside.indexOf(true), inside.indexOf(false, inside.indexOf(true))]
        if (first < 0 || end < 0) return ''
        const [left, right] = [x(roof.strips[first][0].x[0]), x(roof.strips[end][0].x[0])]
        if (right - left > 12) return ''
        // Pieces less than a pixel tall don't run along it: the ridge starts right beside its foot.
        const along = drawn.filter(([x1, y1, x2, y2]) => Math.abs(y1 - y2) > 1 && Math.min(y1, y2) <= y(c) && Math.max(y1, y2) > y(c) && (x1 + x2) / 2 > left - 2.5 && (x1 + x2) / 2 < right + 2.5).length
        widths.push([right - left, along])
        return along
      }).join('')
      // How wide it is where it has its outline. Without one, all of it.
      const counted = lines.includes('2') ? widths.filter(([, n]) => n === 2) : widths
      return { lines, width: counted.reduce((all, [w]) => all + w, 0) / counted.length }
    })
    for (const { lines } of seen) {
      expect(lines.length, lines).toBeGreaterThan(15)
      // It may end once on its way up, where the arm gets thinner. The one at its foot is where it leaves its region.
      expect(lines).toMatch(/^1?2*0*$/)
    }
    const outlined = seen.filter(({ lines }) => lines.includes('2')).map(({ width }) => width)
    const bare = seen.filter(({ lines }) => !lines.includes('2')).map(({ width }) => width)
    expect(outlined.length, JSON.stringify(seen)).toBeGreaterThanOrEqual(2)
    expect(bare.length).toBeGreaterThanOrEqual(3)
    // Lines on both sides of five pixels would leave next to nothing of it.
    expect(Math.min(...outlined)).toBeGreaterThan(Math.max(5, ...bare))
  })
  it('draws the ridge between income and cash along its whole length', () => {
    for (const [s, id] of [[buyer(), 'us'], [buyer(), 'travis-county-tx'], [buyer({ annualIncome: 35_000 }), 'us'], [buyer({ annualIncome: 400_000, cash: 150_000 }), 'los-angeles-county-ca']] as const) {
      const { roof, x, y } = draw(s, id, 1 / 1000, 'page')
      const drawn = folds(roof, x, y)
      // Where, in each strip, the first plane that income decides lies straight on top of one that cash decides.
      // Left out: the very start, where the blue below it is still thinner than an outline.
      const ridge = roof.strips.flatMap((strip) => {
        const i = strip.findIndex((p, j) => p.spot.decidedBy === 'income' && strip[j - 1]?.spot.decidedBy === 'cash' && !strip[j - 1].spot.parked)
        const below = i > 0 ? y(strip[i - 1].bottom[0]) - y(strip[i - 1].top[0]) : 0
        return below > 12 ? [{ from: strip[i].x[0], to: strip[i].x[1], cash: strip[i].bottom[0] }] : []
      })
      const length = (all: { from: number; to: number }[]) => all.reduce((sum, r) => sum + x(r.to) - x(r.from), 0)
      const outlined = ridge.filter((r) => drawn.some(([x1, y1]) => x1 === r.from && Math.abs(y1 - r.cash) < 1))
      expect(length(ridge), id).toBeGreaterThan(100)
      // A steep red sliver can cross it, and that isn't outlined either.
      expect(length(outlined) / length(ridge), id).toBeGreaterThan(0.98)
    }
  })
  it('draws it as well where lines too thin to see cut the blue part into slices, as with a down payment in dollars', () => {
    for (const [place, annualIncome, cash, monthlyDebts, dollars, width] of [
      [REAL.brooklyn, 105_000, 280_000, 500, 79_000, 528], [REAL.travis, 250_000, 150_000, 500, 40_000, 528], [REAL.manhattan, 250_000, 150_000, 500, 65_000, 340],
    ] as const) {
      const s = buyer({ annualIncome, cash, monthlyDebts, down: { kind: 'dollars', value: dollars } })
      const height = width * 0.92
      const [most, saved] = [axisMax(annualIncome, 1.75, 60_000), axisMax(cash, 2, 40_000)]
      const roof = buildRoof(spotFinder(s, place, RATES), { income: [0, most], cash: [0, saved] }, { columns: 8, rows: 40, finest: width < 400 ? 1 / 500 : 1 / 1000, stops: incomeCeilings(s, place).map((c) => c.line) })
      const [x, y] = [linear(0, most, 0, width), linear(0, saved, height, 0)]
      const lines = printed(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))
      let [ridge, drawn, hairlines] = [0, 0, 0]
      for (let right = 2.3; right < width - 2; right++) {
        const strip = roof.strips.find(([p]) => x(p.x[1]) > right)!
        const share = (right - x(strip[0].x[0])) / (x(strip[0].x[1]) - x(strip[0].x[0]))
        const at = ([a, b]: [number, number]) => y(a + (b - a) * share)
        // Nothing but gold for 14 pixels up from here, and below nothing but blue, apart from the hairlines.
        const first = strip.findIndex((p, i) => p.spot.decidedBy === 'income' && !p.spot.parked && at(p.bottom) - at(p.top) > 14 && strip[i - 1]?.spot.decidedBy === 'cash')
        if (first < 0) continue
        const up = at(strip[first].bottom)
        const below = strip.slice(0, first).filter((p) => at(p.top) < up + 14)
        if (up > height - 14 || !below.every((p) => p.spot.decidedBy === 'cash' || (p.spot.decidedBy === 'down' && at(p.bottom) - at(p.top) < 1))) continue
        ridge++
        if (below.length > 1) hairlines++
        if (lines.some(([x1, y1, x2, y2]) => x1 > right !== x2 > right && Math.abs(y1 + ((right - x1) / (x2 - x1)) * (y2 - y1) - up) < 1.5)) drawn++
      }
      expect(Math.min(ridge, hairlines), place.name).toBeGreaterThan(60)
      expect(drawn / ridge, `${place.name}: ${drawn} of ${ridge}`).toBeGreaterThan(0.97)
    }
  })
  it('draws the border of a well-paid buyer with little saved as one line, however steeply it climbs', () => {
    // It broke into hooks and doubled lines for more than a third of them.
    const rows = Array.from({ length: 92 }, (_, i) => 4 * i + 2.3)
    for (const [place, annualIncome, debtLimitPercent, reserveMonths, homeType] of [
      [REAL.us, 280_000, 50, 3, 'condo'], [REAL.baltimoreCity, 280_000, 50, 2, 'condo'], [REAL.sarasota, 280_000, 50, 2, 'house'], [REAL.sarasota, 460_000, 50, 2, 'house'],
      [REAL.maricopa, 460_000, 50, 3, 'condo'], [REAL.pima, 330_000, 50, 3, 'condo'], [REAL.pima, 460_000, 50, 3, 'house'], [REAL.travis, 330_000, 43, 3, 'condo'],
    ] as const) {
      const s = buyer({ annualIncome, cash: 9_000, debtLimitPercent, reserveMonths, homeType, firstTimeBuyer: true })
      const [most, saved] = [axisMax(s.annualIncome, 1.75, 60_000), axisMax(s.cash, 2, 40_000)]
      const roof = buildRoof(spotFinder(s, place, RATES), { income: [0, most], cash: [0, saved] }, { columns: 8, rows: 40, finest: 1 / 1000, stops: incomeCeilings(s, place).map((c) => c.line) })
      const [x, y] = [linear(0, most, 0, 444), linear(0, saved, 408, 0)]
      const lines = printed(strokes(folds(roof, x, y), x, y, 6, mayEnd(roof, x, y)))
      // How many lines each row of pixels meets, from the top of the sheet to where nothing can be bought.
      const met = rows.map((row) => lines.filter(([, y1, , y2]) => (y1 > row) !== (y2 > row)).length).join('')
      expect(met, `${place.name}, $${annualIncome}`).toMatch(/^1{70,}0*$/)
    }
  })
  it('prints the price of a line once where it only cuts the corner', () => {
    let twice = 0
    fc.assert(fc.property(who, fc.constantFrom('us', 'travis-county-tx', 'san-francisco-ca'), fc.boolean(), (s, id, narrow) => {
      const { finder, domain, roof } = draw(s, id)
      const levels = ticks(Math.max(finder(domain.income[1])(domain.cash[1]).price, 1), 8)
      const { prices } = edgeLabels(roof, { left: 50, top: 26, ...size }, { levels, price: 0, homePrice: null, solid: [], dashed: [] }, { x: -99, y: -99 }, narrow)
      prices.forEach((a, i) => prices.slice(i + 1).filter((b) => b.text === a.text).forEach((b) => {
        twice++
        expect(Math.hypot(a.x - b.x, a.y - b.y), `${id} ${a.text}`).toBeGreaterThan(100)
      }))
    }), runs(150))
    // Long lines do get their price at both ends.
    expect(twice).toBeGreaterThan(20)
  })
  it('explains the two side views in numbers that match them', () => {
    const s = buyer()
    const finder = spotFinder(s, placeOf(getArea('travis-county-tx')!), RATES)
    const front = walk((v) => finder(v)(s.cash), 0, 200_000, 24, 50)
    const side = walk(finder(s.annualIncome), 0, 150_000, 24, 40)
    const notes = insights(front, side, s.cash, [])
    expect(notes).toHaveLength(2)
    const enough = Number(/Past \$([\d,]+)/.exec(notes[0])![1].replace(/,/g, ''))
    expect(finder(enough + 20_000)(s.cash).price - finder(enough + 2_000)(s.cash).price).toBeLessThan(1)
    expect(finder(enough - 2_000)(s.cash).price - finder(enough - 12_000)(s.cash).price).toBeGreaterThan(10_000)
    const said = /(?:Until|Up to|From \$[\d,]+ to) \$([\d,]+).*?about \$([\d.]+) of price\. After that, about (?:\$([\d.]+)|(\d+) cents)\./.exec(notes[1])!
    const [bend, before, dollars, cents] = said.slice(1).map((n) => Number((n ?? '').replace(/,/g, '')))
    const after = dollars || cents / 100
    const perDollar = (from: number, to: number) => (finder(s.annualIncome)(to).price - finder(s.annualIncome)(from).price) / (to - from)
    expect(Math.abs(perDollar(bend - 12_000, bend - 2_000) - before)).toBeLessThan(1)
    expect(Math.abs(perDollar(bend + 2_000, 150_000) - after)).toBeLessThan(0.15)
    expect(stretches(side).every((p) => p.tone === toneOf(side[stretches(side).indexOf(p)]?.spot ?? side[0].spot) || p.points.length === 2)).toBe(true)
    expect(contour(buildRoof(finder, { income: [0, 200_000], cash: [0, 150_000] }), 300_000).length).toBeGreaterThan(0)
  })
})
