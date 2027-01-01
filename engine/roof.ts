import { costPieces, pieceAt, type Place } from './place'
import { buildPrograms, type ProgramId } from './programs'
import type { RatesByTerm } from './rates'
import { borrowerOf, decider, maxPrice, overridesOf, type Column, type Decider, type Scenario } from './scenario'
import { loanAt } from './solver'

/**
 * Geometry for the main chart: income across, cash up, coloured by the rule that decides the price.
 *
 * The highest price is a set of flat planes that meet at straight creases, like a folded roof. So
 * there is no need to sample a grid of pixels. We walk up a few columns, find every crease by
 * bisection, and join matching creases between columns with straight lines. Where two columns
 * disagree about which planes they cross, we split the gap and look again.
 */

export interface Spot {
  price: number
  decidedBy: Decider
  /** Holding on purpose: just inside a cheaper price tier, for example at 20% down, or in front of a tax. */
  parked: boolean
  /** Holding in front of a tax on the whole price, or of a higher one on the whole loan. */
  step: false | 'price' | 'loan'
  ltv: number
  program: ProgramId | null
  /** Same key = same flat plane. */
  key: string
}

export type SpotAt = (value: number) => Spot

const NOWHERE: Spot = { price: 0, decidedBy: 'nothing', parked: false, step: false, ltv: 0, program: null, key: 'none' }

/** The answer at any income and cash, with everything else about the buyer unchanged. */
export function spotFinder(s: Scenario, place: Place, rates: RatesByTerm): (income: number) => SpotAt {
  return (income) => {
    const buyer = { ...s, annualIncome: income }
    const programs = buildPrograms(borrowerOf(buyer), rates)
    const pieces = costPieces(place, overridesOf(buyer))
    const column: Column = new Map()
    return (cash) => {
      const { solution, program, sheet } = maxPrice({ ...buyer, cash }, place, programs, pieces, column)
      if (!solution.price) return NOWHERE
      const decidedBy = decider(solution)
      const step = solution.binding.includes('step') ? 'price' : solution.binding.includes('loanStep') ? 'loan' : false
      // With a down payment the buyer chose, the answer sits at that share because they said so.
      const parked = Boolean(step) || (decidedBy === 'cash' && solution.atTierEdge && s.down.kind === 'best')
      const plan = programs.find((p) => p.id === program)!
      const { from, closingRate, loanStep } = pieceAt(pieces, solution.price)
      const large = loanStep && solution.loan >= loanAt(loanStep, solution.tier!)
      const { frontEnd, backEnd, floor } = sheet!
      // USDA loans have two limits on the payment, and the lower one counts. A jumbo loan that can't get any smaller is a plane of its own.
      const housing = frontEnd !== null && frontEnd * income < backEnd! * income - s.monthlyDebts * 12
      const smallest = solution.loan < floor(place.limits) + 1
      return {
        price: solution.price, decidedBy, parked, step, ltv: solution.ltv, program,
        key: `${program}${plan.sheets.indexOf(sheet!)}|${decidedBy}|${solution.tier?.ltvHi}|${step || (parked ? 'tier' : '')}|${from}|${closingRate}${large ? '|large' : ''}${housing ? '|housing' : ''}${smallest ? '|smallest' : ''}`,
      }
    }
  }
}

export interface Run {
  from: number
  to: number
  spot: Spot
  priceFrom: number
  priceTo: number
}

/** Evenly spaced places to look, and the ones where something is known to end. */
const looks = (lo: number, hi: number, steps: number, stops: number[]) =>
  [...Array.from({ length: steps }, (_, i) => lo + ((hi - lo) * (i + 1)) / steps), ...stops.filter((n) => n > lo && n < hi)].sort((a, b) => a - b)

/** Where a plane is likely to end. */
interface Hint {
  key: string
  at: number
}

/**
 * Walk one line through the map and return every plane it crosses, with exact edges. `stops`: where a loan ends at some
 * income, the price can peak just before it, and samples on both sides of a narrow peak look the same. `hints` only
 * save time: an edge is found without them too.
 */
export function walk(at: SpotAt, lo: number, hi: number, steps: number, precision: number, stops: number[] = [], hints: Hint[] = []): Run[] {
  const runs: Run[] = []
  // Every line looks at the same places, whatever its hints. With a small down payment many planes are thinner than the
  // precision. Lines that find different ones look like a corner of the map, which would then be cut up for nothing.
  const sample = (hi - lo) / steps
  const grid = sample / 2 ** Math.ceil(Math.log2(sample / precision))
  const snap = (value: number) => lo + Math.round((value - lo) / grid) * grid
  let here = at(lo)
  let from = lo
  let priceFrom = here.price
  // The furthest point known to be on the current plane. Each plane ends on its own price, so a real
  // jump is drawn as a jump and "nothing works" stays flat at $0.
  let a = lo
  let priceA = here.price

  for (const end of looks(lo, hi, steps, stops)) {
    const target = at(end)
    // There can be many thin planes between two samples: a whole climb, when the axis reaches far past it. So keep crossing
    // edges until we reach the target. The limit only stops a loop that would never end.
    for (let guard = 0; here.key !== target.key && guard < 60; guard++) {
      let b = end
      let next = target
      const look = (value: number) => {
        const spot = at(value)
        const ahead = spot.key === here.key
        if (ahead) [a, priceA] = [value, spot.price]
        else [b, next] = [value, spot]
        return ahead
      }
      const hint = hints.find((h) => h.key === here.key && snap(h.at) > a && snap(h.at) < b)
      if (hint) {
        // From there toward the edge, in longer and longer steps, until it lies between two of them.
        const guess = snap(hint.at)
        const ahead = look(guess)
        for (let far = grid; ; far *= 4) {
          const value = ahead ? guess + far : guess - far
          if (value <= a || value >= b || look(value) !== ahead) break
        }
      }
      while (b - a > grid * 1.5) look(snap((a + b) / 2))
      runs.push({ from, to: b, spot: here, priceFrom, priceTo: priceA })
      here = next
      from = a = b
      priceFrom = priceA = next.price
    }
    if (here.key !== target.key) here = target
    a = end
    priceA = target.price
  }
  runs.push({ from, to: hi, spot: here, priceFrom, priceTo: priceA })
  return runs
}

/** The same plane over a different stretch, with the prices that go with it. */
function moveEdges(r: Run, from: number, to: number): Run {
  const slope = r.to > r.from ? (r.priceTo - r.priceFrom) / (r.to - r.from) : 0
  return { ...r, from, to, priceFrom: r.priceFrom + slope * (from - r.from), priceTo: r.priceTo + slope * (to - r.to) }
}

export interface Domain {
  income: [number, number]
  cash: [number, number]
}

/** A four-sided patch of one plane, between two columns. */
export interface Patch {
  spot: Spot
  x: [number, number]
  /** Cash at the bottom and top edges, for the left and right columns. */
  bottom: [number, number]
  top: [number, number]
  priceBottom: [number, number]
  priceTop: [number, number]
}

export interface Roof {
  domain: Domain
  /** Columns from left to right; each holds its patches from bottom to top. */
  strips: Patch[][]
}

export interface RoofOptions {
  columns: number
  rows: number
  /** Finest split, as a share of the width. */
  finest: number
  /** Incomes where something ends. See `walk`. */
  stops?: number[]
}

export function buildRoof(finder: (income: number) => SpotAt, domain: Domain, options: RoofOptions = { columns: 8, rows: 40, finest: 1 / 500 }): Roof {
  const [x0, x1] = domain.income
  const [y0, y1] = domain.cash
  const width = x1 - x0
  const precision = (y1 - y0) / 6000
  const column = (x: number, hints?: Hint[]) => walk(finder(x), y0, y1, options.rows, precision, [], hints)
  /** Where the edges halfway between two columns should be. */
  const halfwayUp = (a: Run[], b: Run[]): Hint[] => {
    const nearest = (runs: Run[], r: Run) => runs.reduce<Run | null>((best, q) => (
      q.spot.key === r.spot.key && (!best || Math.abs(q.to - r.to) < Math.abs(best.to - r.to)) ? q : best), null)
    return [
      ...a.map((r, i) => ({ key: r.spot.key, at: (r.to + (b[i]?.spot.key === r.spot.key ? b[i] : nearest(b, r) ?? r).to) / 2 })),
      ...b.filter((r) => !a.some((q) => q.spot.key === r.spot.key)).map((r) => ({ key: r.spot.key, at: r.to })),
    ]
  }
  const same = (a: Run[], b: Run[]) => a.length === b.length && a.every((r, i) => r.spot.key === b[i].spot.key)

  const strips: Patch[][] = []
  const join = (xa: number, a: Run[], xb: number, b: Run[]) =>
    strips.push(a.map((r, i) => ({
      spot: r.spot, x: [xa, xb],
      bottom: [r.from, b[i].from], top: [r.to, b[i].to],
      priceBottom: [r.priceFrom, b[i].priceFrom], priceTop: [r.priceTo, b[i].priceTo],
    })))
  /**
   * The two columns cross different planes even at the finest split: a corner lies between. Planes they
   * share at the bottom and the top still join up; only what differs is extended to the middle.
   */
  const corner = (xa: number, a: Run[], xb: number, b: Run[]) => {
    const fewest = Math.min(a.length, b.length)
    const mean = (n: number, m: number) => (n + m) / 2
    // An edge that moves far between columns this close is either very steep or two different edges.
    // It is steep if the column halfway between has it right where a straight line would.
    let halfway: Run[] | null = null
    const sameEdge = (key: string, side: 'from' | 'to', p: number, q: number) => {
      const jump = Math.abs(p - q)
      if (jump < (y1 - y0) / 40) return true
      halfway ??= column(mean(xa, xb), halfwayUp(a, b))
      return halfway.some((r) => r.spot.key === key && Math.abs(r[side] - mean(p, q)) < jump * 0.1)
    }
    let low = 0
    while (low < fewest && a[low].spot.key === b[low].spot.key && sameEdge(a[low].spot.key, 'to', a[low].to, b[low].to)) low++
    let high = 0
    while (high < fewest - low) {
      const [p, q] = [a[a.length - 1 - high], b[b.length - 1 - high]]
      if (p.spot.key !== q.spot.key || !sameEdge(p.spot.key, 'from', p.from, q.from)) break
      high++
    }
    const floor = low ? mean(a[low - 1].to, b[low - 1].to) : y0
    const ceiling = Math.max(floor, high ? mean(a[a.length - high].from, b[b.length - high].from) : y1)

    // Where one column has nothing between the shared planes, they meet at a single point.
    const meet = !high ? y1 : !low ? y0 : mean(floor, ceiling)

    const middle = (mine: Run[], other: Run[]): Run[] => {
      const [under, over] = mine.length > low + high ? [floor, ceiling] : [meet, meet]
      const inside = (n: number) => Math.min(ceiling, Math.max(floor, n))
      return mine.map((r, i) => {
        const above = mine.length - 1 - i
        const twin = i < low ? other[i] : above < high ? other[other.length - 1 - above] : null
        if (!twin) return moveEdges(r, i === low ? floor : inside(r.from), above === high ? ceiling : inside(r.to))
        const between = {
          ...r, from: mean(r.from, twin.from), to: mean(r.to, twin.to),
          priceFrom: mean(r.priceFrom, twin.priceFrom), priceTo: mean(r.priceTo, twin.priceTo),
        }
        return moveEdges(between, above === high - 1 ? over : between.from, i === low - 1 ? under : between.to)
      })
    }
    const xm = (xa + xb) / 2
    join(xa, a, xm, middle(a, b))
    join(xm, middle(b, a), xb, b)
  }

  const fill = (xa: number, a: Run[], xb: number, b: Run[]) => {
    const wide = xb - xa > width * options.finest
    if (!wide) return same(a, b) ? join(xa, a, xb, b) : corner(xa, a, xb, b)
    const xm = (xa + xb) / 2
    const m = column(xm, halfwayUp(a, b))
    // Straight creases: if the middle column agrees with a straight line, the whole gap is done.
    const straight = same(a, b) && same(a, m) && m.every((r, i) => Math.abs(r.to - (a[i].to + b[i].to) / 2) < precision * 4)
    if (straight) return join(xa, a, xb, b)
    fill(xa, a, xm, m)
    fill(xm, m, xb, b)
  }

  let xa = x0
  let a = column(x0)
  for (const xb of looks(x0, x1, options.columns, options.stops ?? [])) {
    const b = column(xb)
    fill(xa, a, xb, b)
    ;[xa, a] = [xb, b]
  }
  return { domain, strips }
}

export type Segment = [x1: number, y1: number, x2: number, y2: number]

/** Everywhere on the map with this price. Price is flat within each patch, so each piece is one straight segment. */
export function contour(roof: Roof, price: number): Segment[] {
  const out: Segment[] = []
  for (const strip of roof.strips) {
    for (const p of strip) {
      const corners: [number, number, number][] = [
        [p.x[0], p.bottom[0], p.priceBottom[0]], [p.x[1], p.bottom[1], p.priceBottom[1]],
        [p.x[1], p.top[1], p.priceTop[1]], [p.x[0], p.top[0], p.priceTop[0]],
      ]
      const hits: [number, number][] = []
      for (let i = 0; i < 4; i++) {
        const [xa, ya, pa] = corners[i]
        const [xb, yb, pb] = corners[(i + 1) % 4]
        if (pa < price === pb < price) continue
        const t = (price - pa) / (pb - pa)
        hits.push([xa + (xb - xa) * t, ya + (yb - ya) * t])
      }
      for (let i = 0; i + 1 < hits.length; i += 2) out.push([...hits[i], ...hits[i + 1]])
    }
  }
  return out
}
