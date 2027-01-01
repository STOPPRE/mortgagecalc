import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildRoof, contour, spotFinder, walk, type Domain, type Patch } from '@/engine/roof'
import { incomeCeilings } from '@/engine/explain'
import { evaluate } from '@/engine/scenario'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Where a point falls in the drawing, and the price the drawing implies there. */
function read(patches: Patch[], x: number, y: number) {
  for (const p of patches) {
    const t = (x - p.x[0]) / (p.x[1] - p.x[0])
    const lo = mix(p.bottom[0], p.bottom[1], t)
    const hi = mix(p.top[0], p.top[1], t)
    if (y < lo || y > hi) continue
    const v = hi === lo ? 0 : (y - lo) / (hi - lo)
    return {
      spot: p.spot, edge: Math.min(y - lo, hi - y),
      price: mix(mix(p.priceBottom[0], p.priceBottom[1], t), mix(p.priceTop[0], p.priceTop[1], t), v),
    }
  }
  return null
}

const shoppers = fc.record({
  annualIncome: fc.oneof({ weight: 3, arbitrary: between(60_000, 400_000) }, between(400_000, 1_200_000)),
  cash: fc.oneof({ weight: 3, arbitrary: between(15_000, 400_000) }, between(400_000, 3_000_000)),
  monthlyDebts: between(0, 1_500),
  creditScore: fc.integer({ min: 580, max: 820 }),
  firstTimeBuyer: fc.boolean(),
  va: fc.constantFrom('none' as const, 'none' as const, 'first' as const),
  usdaArea: fc.constantFrom(false, false, true),
  program: fc.constantFrom('best' as const, 'best' as const, 'best' as const, 'jumbo' as const, 'usda' as const, 'fha' as const),
  debtLimitPercent: fc.constantFrom(28, 36, 43, 50),
  reserveMonths: fc.integer({ min: 0, max: 6 }),
  hoaPerMonth: fc.constantFrom(0, 0, 250),
}).map(buyer)

describe('the roof chart', () => {
  it('shows the same deciding rule and price as the engine, all over the map', () => {
    let wrongRule = 0
    let checked = 0
    fc.assert(fc.property(shoppers, placeArb, fc.array(fc.tuple(between(0.01, 0.99), between(0.01, 0.99)), { minLength: 25, maxLength: 25 }), (s, place, spots) => {
      const domain = { income: [s.annualIncome * 0.4, s.annualIncome * 1.8] as [number, number], cash: [0, s.cash * 2.2] as [number, number] }
      const finder = spotFinder(s, place, RATES)
      const roof = buildRoof(finder, domain, { columns: 8, rows: 40, finest: 1 / 500, stops: incomeCeilings(s, place).map((c) => c.line) })
      for (const [u, v] of spots) {
        const income = mix(...domain.income, u)
        const cash = mix(...domain.cash, v)
        const strip = roof.strips.find((p) => income >= p[0].x[0] && income <= p[0].x[1])!
        const drawn = read(strip, income, cash)!
        const truth = finder(income)(cash)
        expect(drawn).not.toBeNull()
        // Prices can climb $20 for each $1 of cash, so allow for a point being drawn one pixel off, either way.
        const [dx, dy] = [(domain.income[1] - domain.income[0]) / 500, (domain.cash[1] - domain.cash[0]) / 500]
        const near = [[-1, -1], [1, 1], [-1, 1], [1, -1]].map(([i, j]) => finder(income + i * dx)(Math.max(0, cash + j * dy)))
        const prices = [...near, truth].map((spot) => spot.price)
        const blur = Math.max(...prices) - Math.min(...prices)
        // A plane drawn a fraction of a pixel past its edge keeps rising there, to a price that no point next to it has.
        const edge = new Set([...near, truth].map((spot) => spot.key)).size > 1
        const past = edge ? Math.max(...prices) * (dx / income + dy / Math.max(dy, cash)) : 0
        expect(Math.abs(drawn.price - truth.price)).toBeLessThan(blur + past + truth.price * 0.0005 + 25)
        if (!truth.price) expect(drawn.price).toBeLessThan(blur + past + 1)
        checked++
        // Points on a crease can fall either side of it, so one pixel off is fine here as well.
        if (![truth, ...near].some((spot) => spot.decidedBy === drawn.spot.decidedBy)) wrongRule++
      }
    }), runs(120))
    expect(wrongRule / checked).toBeLessThan(0.0015)
  })

  it('keeps planes apart that differ only in their price sheet', () => {
    // Insurance costs more above a 45% debt ratio, and so do loans over the baseline limit. Joined into one plane, both would be drawn wrong.
    const place = { ...PLACE, limits: { baseline: 855_400, conforming: 1_283_100, fha: 1_283_100 } }
    // USDA has one limit on housing and one on housing plus debts. With $900 of debts, the second is the lower one up to $90,000 of income.
    const usda = { program: 'usda', usdaArea: true, monthlyDebts: 900 } as const
    for (const [annualIncome, cash, creditScore, more] of [[200_000, 120_000, 640, {}], [120_000, 60_000, 760, {}], [260_000, 250_000, 760, {}], [85_000, 60_000, 740, usda]] as const) {
      const finder = spotFinder(buyer({ program: 'conventional', debtLimitPercent: 50, creditScore, annualIncome, cash, ...more }), place, RATES)
      const domain = { income: [annualIncome * 0.4, annualIncome * 1.8] as [number, number], cash: [0, cash * 2.2] as [number, number] }
      const roof = buildRoof(finder, domain)
      for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) {
        const [income, at] = [mix(...domain.income, i / 40.3), mix(...domain.cash, j / 40.7)]
        const drawn = read(roof.strips.find((p) => income >= p[0].x[0] && income <= p[0].x[1])!, income, at)!
        const { price } = finder(income)(at)
        expect(Math.abs(drawn.price - price) / Math.max(price, 100_000), `$${Math.round(income)}, $${Math.round(at)}`).toBeLessThan(0.005)
      }
    }
  })

  it('draws the two views from the side as they are, for any buyer', () => {
    // Every plane is one straight line there. A plane that bends in the middle would be drawn far off.
    let points = 0
    const check = (s: ReturnType<typeof buyer>, place: typeof PLACE) => {
      const finder = spotFinder(s, place, RATES)
      const stops = incomeCeilings(s, place).map((c) => c.line)
      const [maxIncome, maxCash] = [s.annualIncome * 1.8, s.cash * 2.2]
      const views = [[(v: number) => finder(v)(s.cash), maxIncome, stops], [finder(s.annualIncome), maxCash, []]] as const
      for (const [at, max, ends] of views) {
        const lines = walk(at, 0, max, 24, max / 4_000, [...ends])
        const height = Math.max(...lines.flatMap((r) => [r.priceFrom, r.priceTo]))
        for (let i = 1; i < 60; i++) {
          const v = (max * i) / 60.7
          const line = lines.find((r) => v >= r.from && v <= r.to)!
          // An edge is found to within a 4,000th of the axis, and a steep line leans as much.
          const near = max / 4_000
          if (Math.min(v - line.from, line.to - v) < 2 * near) continue
          const drawn = mix(line.priceFrom, line.priceTo, (v - line.from) / (line.to - line.from))
          points++
          expect(Math.abs(drawn - at(v).price), `${line.spot.key} at ${Math.round(v)}`).toBeLessThan(height * 0.01 + Math.abs(at(v + near).price - at(v).price) + 25)
        }
      }
    }
    // USDA's limit on housing and its limit on housing plus debts cross at $90,000 of income here.
    check(buyer({ program: 'usda', usdaArea: true, monthlyDebts: 900, debtLimitPercent: 50, annualIncome: 85_000, cash: 60_000 }), PLACE)
    fc.assert(fc.property(shoppers, placeArb, (s, place) => check(s, place)), runs(150))
    expect(points).toBeGreaterThan(8_000)
  })

  it('follows an edge that bends to within a thousandth of the height', () => {
    const edge = (x: number) => 500 + 400 * Math.sin(3 * Math.PI * x)
    const at = (x: number) => (y: number) => ({ price: y, decidedBy: 'cash' as const, parked: false, step: false as const, ltv: 0, program: null, key: y < edge(x) ? 'under' : 'over' })
    const roof = buildRoof(at, { income: [0, 1], cash: [0, 1_000] })
    for (let i = 0; i < 1_000; i++) {
      const x = (i + 0.5) / 1_000
      const under = roof.strips.find((p) => x >= p[0].x[0] && x <= p[0].x[1])![0]
      expect(Math.abs(mix(...under.top, (x - under.x[0]) / (under.x[1] - under.x[0])) - edge(x)), `at ${x}`).toBeLessThan(1)
    }
  })

  it('leaves no gaps: every column is covered from bottom to top', () => {
    const s = buyer()
    const domain = { income: [50_000, 200_000] as [number, number], cash: [0, 130_000] as [number, number] }
    const roof = buildRoof(spotFinder(s, PLACE, RATES), domain)
    let x = domain.income[0]
    for (const strip of roof.strips) {
      expect(strip[0].x[0]).toBeCloseTo(x, 6)
      x = strip[0].x[1]
      for (const side of [0, 1] as const) {
        expect(strip[0].bottom[side]).toBe(0)
        expect(strip.at(-1)!.top[side]).toBe(130_000)
        for (let i = 1; i < strip.length; i++) expect(strip[i].bottom[side]).toBe(strip[i - 1].top[side])
      }
    }
    expect(x).toBe(domain.income[1])
  })

  it('price lines pass through points with exactly that price', () => {
    const s = buyer()
    const finder = spotFinder(s, PLACE, RATES)
    const roof = buildRoof(finder, { income: [50_000, 200_000], cash: [0, 130_000] })
    const { price } = evaluate(s, PLACE, RATES).best!
    const lines = contour(roof, price)
    expect(lines.length).toBeGreaterThan(3)
    for (const [x1, y1, x2, y2] of lines) expect(Math.abs(finder((x1 + x2) / 2)((y1 + y2) / 2).price - price)).toBeLessThan(price * 0.004)
    // And the buyer's own spot is on it.
    const nearest = Math.min(...lines.map(([x1, y1, x2, y2]) => {
      const [ax, ay, bx, by] = [x1 / 150_000, y1 / 130_000, x2 / 150_000, y2 / 130_000]
      const [px, py] = [s.annualIncome / 150_000, s.cash / 130_000]
      const len = (bx - ax) ** 2 + (by - ay) ** 2
      const t = len ? Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len)) : 0
      return Math.hypot(ax + (bx - ax) * t - px, ay + (by - ay) * t - py)
    }))
    expect(nearest).toBeLessThan(0.004)
  })

  it('finds thin planes that sit between two samples', () => {
    const at = (x: number) => ({ price: x, decidedBy: 'cash' as const, parked: false, step: false as const, ltv: 0, program: null, key: x < 5.02 ? 'a' : x < 5.09 ? 'thin' : 'b' })
    expect(walk(at, 0, 10, 10, 1e-4).map((r) => r.spot.key)).toEqual(['a', 'thin', 'b'])
  })

  it('finds every edge with a good guess where it is, a bad one, or none', () => {
    // Columns next to each other are nearly the same, so each one tells the next where to look. That must only save time.
    const precision = 1e-4
    let [asked, helped] = [0, 0]
    const gaps = fc.array(between(0.03, 0.2), { minLength: 1, maxLength: 7 })
    const guesses = fc.array(fc.tuple(fc.integer({ min: 0, max: 7 }), fc.oneof(fc.constant(0), between(-2 * precision, 2 * precision), between(-0.05, 0.05), between(-1, 1))), { maxLength: 12 })
    fc.assert(fc.property(gaps, guesses, (all, off) => {
      const edges = all.map((_, i) => all.slice(0, i + 1).reduce((a, b) => a + b, 0)).filter((edge) => edge < 0.98)
      let looks = 0
      const at = (x: number) => { looks++; return { price: x, decidedBy: 'cash' as const, parked: false, step: false as const, ltv: 0, program: null, key: String(edges.filter((edge) => edge <= x).length) } }
      const check = (hints: { key: string; at: number }[]) => {
        looks = 0
        const runs = walk(at, 0, 1, 40, precision, [], hints)
        expect(runs.map((r) => r.spot.key)).toEqual([...edges, 1].map((_, i) => String(i)))
        runs.forEach((r, i) => {
          const end = edges[i] ?? 1
          for (const found of [r.to, r.priceTo]) expect(Math.abs(found - end), `edge ${i} at ${end}`).toBeLessThanOrEqual(precision)
          expect(Math.abs(r.priceFrom - r.from)).toBeLessThanOrEqual(precision)
        })
        return looks
      }
      const without = check([])
      check(off.map(([i, by]) => ({ key: String(i), at: (edges[i] ?? 0.5) + by })))
      asked += without
      helped += check(edges.map((edge, i) => ({ key: String(i), at: edge + precision / 3 })))
    }), runs(400))
    expect(helped / asked).toBeLessThan(0.75)
  })

  it('gives the same answer for any amount of savings, whatever was asked before', () => {
    // It keeps what it worked out for one amount, to save time with the next.
    let [compared, kinds] = [0, new Set<string>()]
    fc.assert(fc.property(scenarioArb.filter((s) => s.annualIncome > 20_000), placeArb, fc.array(between(0, 2.2), { minLength: 12, maxLength: 12 }), (s, place, shares) => {
      const kept = spotFinder(s, place, RATES)(s.annualIncome)
      for (const share of shares) {
        const [spot, fresh] = [kept, spotFinder(s, place, RATES)(s.annualIncome)].map((at) => at(s.cash * share))
        expect(spot.key, `$${s.cash * share}: ${JSON.stringify(s)}`).toBe(fresh.key)
        expect(Math.abs(spot.price - fresh.price)).toBeLessThan(0.005)
        if (!spot.price) continue
        compared++
        kinds.add(spot.key.replace(/[\d.]+/g, '#'))
      }
    }), runs(1_000))
    expect(compared).toBeGreaterThan(4_000)
    expect(kinds.size).toBeGreaterThan(30)
  })

  it('gives two spots the same key only if they lie on one flat plane', () => {
    // On a flat plane, the price halfway between two spots is halfway between their prices.
    let compared = 0
    const step = between(-0.05, 0.05)
    const spots = fc.array(fc.tuple(between(0, 1), between(0, 1), step, step), { minLength: 25, maxLength: 25 })
    const across = (u: number, v: number, du: number, dv: number): [number, number, number, number][] => [[u, v, du, dv]]
    fc.assert(fc.property(scenarioArb.filter((s) => s.annualIncome > 20_000 && s.cash > 5_000), placeArb, spots, (s, place, all) => {
      const finder = spotFinder(s, place, RATES)
      for (const [u, v, du, dv] of all) {
        const [from, to] = [[u, v], [u + du, v + dv]].map(([a, b]) => [Math.max(0, a) * s.annualIncome * 2, Math.max(0, b) * s.cash * 2])
        const [a, middle, b] = [from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to].map(([income, cash]) => finder(income)(cash))
        if (!a.price || a.key !== b.key || a.key !== middle.key) continue
        compared++
        expect(Math.abs(middle.price - (a.price + b.price) / 2), `${a.key}: ${a.price}, ${middle.price}, ${b.price}`).toBeLessThan(1 + middle.price * 1e-6)
      }
    }), {
      ...runs(1_000),
      examples: [
        // Where a jumbo loan reaches its smallest size, more cash stops helping.
        [buyer({ annualIncome: 553_000, cash: 3_000_000, monthlyDebts: 0, program: 'jumbo', debtLimitPercent: 41, termYears: 15, ratePercent: 2.5 }), PLACE, across(0.27, 0.6, 0, 0.3)],
        // A USDA loan lets housing take 29% of income, and all debts together 41%. Up to $120,000 the second one counts.
        [buyer({ annualIncome: 120_000, cash: 60_000, monthlyDebts: 1_200, usdaArea: true, program: 'usda', debtLimitPercent: 45 }), PLACE, across(0.45, 0.2, 0.1, 0)],
      ],
    })
    expect(compared).toBeGreaterThan(5_000)
  })

  it('shows a loan that only works for a few incomes, right below its ceiling', () => {
    // These debts leave room for a USDA loan from about $151,000 on, and at $162,100 it closes. Evenly spaced columns step over that.
    const s = buyer({ usdaArea: true, program: 'usda', debtLimitPercent: 43, monthlyDebts: 5_130, cash: 80_000 })
    const finder = spotFinder(s, PLACE, RATES)
    const domain = { income: [0, 300_000] as [number, number], cash: [0, 150_000] as [number, number] }
    for (const income of [150_000, 168_750, 187_500]) expect(walk(finder(income), ...domain.cash, 40, 25).map((r) => r.spot.decidedBy)).toEqual(['nothing'])
    const drawn = (stops: number[]) => {
      const roof = buildRoof(finder, domain, { columns: 8, rows: 40, finest: 1 / 500, stops })
      return read(roof.strips.find((p) => 160_000 <= p[0].x[1])!, 160_000, 80_000)!.price
    }
    const { price } = finder(160_000)(80_000)
    expect(price).toBeGreaterThan(40_000)
    expect(drawn([])).toBe(0)
    expect(Math.abs(drawn(incomeCeilings(s, PLACE).map((c) => c.line)) - price)).toBeLessThan(price * 0.01)
  })

  it('is quick enough to redraw while someone types', () => {
    const s = buyer({ firstTimeBuyer: true, debtLimitPercent: 50 })
    const finder = spotFinder(s, PLACE, RATES)
    // How many prices it works out is the same on every computer.
    let prices = 0
    buildRoof((income) => { const at = finder(income); return (cash) => { prices++; return at(cash) } }, { income: [50_000, 200_000], cash: [0, 130_000] })
    expect(prices).toBeLessThan(11_000)
    // Rebuilt only when something other than income or cash changes. Generous, because test machines are slow.
    expect(fastest(finder, { income: [50_000, 200_000], cash: [0, 130_000] })).toBeLessThan(75)
  })

  /** Milliseconds of processor time, so that whatever else a shared computer is doing doesn't count. */
  const once = (finder: ReturnType<typeof spotFinder>, domain: Domain) => {
    const before = process.cpuUsage()
    buildRoof(finder, domain)
    const { user, system } = process.cpuUsage(before)
    return (user + system) / 1_000
  }
  /** The fastest of some tries, which is what the code can do: a busy Mac may run the others on its slow cores, which take more than twice as long. */
  const fastest = (finder: ReturnType<typeof spotFinder>, domain: Domain) => Math.min(...Array.from({ length: 15 }, () => once(finder, domain)))

  it('is not cut up for nothing while someone types a down payment', () => {
    // With $200 down, planes are thinner than what is looked for. Columns that found different ones were cut again and again, into a thousand slices.
    for (const id of ['us', 'travis', 'brooklyn', 'manhattan'] as const) for (const value of [150, 200, 500, 1_000, 2_000, 3_500, 5_000]) {
      const s = buyer({ down: { kind: 'dollars', value } })
      const roof = buildRoof(spotFinder(s, REAL[id], RATES), { income: [0, 200_000], cash: [0, 150_000] }, { columns: 8, rows: 40, finest: 1 / 1000, stops: incomeCeilings(s, REAL[id]).map((c) => c.line) })
      expect(roof.strips.length, `${id}, $${value} down`).toBeLessThan(90)
    }
  })

  // One unlucky measurement would fail the check on GitHub and stop a deploy, so it may try again. A real slowdown fails every time.
  it('is about as quick in New York City, where closing taxes jump at nine prices', { retry: 3 }, () => {
    // Each digit typed there froze the page for a second, and on a phone for three. It took more than five times as long as elsewhere.
    const s = buyer({ annualIncome: 171_000, monthlyDebts: 700, cash: 169_000, debtLimitPercent: 50, reserveMonths: 2 })
    // In turn, so that both get the same cores. About 5 after the tests above and 4.3 alone, and from 5.9 to 7.4 with the three slowdowns this was tried with.
    const [taxed, plain] = [REAL.manhattan, REAL.cook].map((place) => spotFinder(s, place, RATES))
    const times = Array.from({ length: 15 }, () => [taxed, plain].map((finder) => once(finder, { income: [0, 300_000], cash: [0, 400_000] })))
    const [slow, usual] = [0, 1].map((i) => Math.min(...times.map((t) => t[i])))
    expect(slow / usual).toBeLessThan(5.5)
  })
})
