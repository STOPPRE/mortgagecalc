import { contour, usd, type Decider, type IncomeCeiling, type Patch, type Roof, type Run, type Segment, type Spot } from '@/engine'
import { NARROW } from './folds'
import { clamp, polyline, xy, type Scale } from './scale'

/** Turns the exact planes from the engine into shapes to draw. No React in here, so it can be tested. */

/** Colour of a plane. Income planes get lighter as the down payment grows. */
export type Tone = 'nothing' | 'cash' | 'loanLimit' | 'down' | 'income-0' | 'income-1' | 'income-2' | 'income-3' | 'income-4'

export function toneOf(spot: Spot): Tone {
  if (spot.decidedBy !== 'income') return spot.decidedBy
  const step = [0.8, 0.85, 0.9, 0.95].findIndex((edge) => spot.ltv <= edge + 1e-6)
  return `income-${step === -1 ? 4 : step}` as Tone
}

/** Patches of one color that touch from the side, or lie less than `gap` apart, one above the other. */
function clusters(strips: Patch[][], gap: number): Patch[][] {
  const tones = strips.map((strip) => strip.map((p) => toneOf(p.spot)))
  const seen = strips.map((strip) => strip.map(() => false))
  const all: Patch[][] = []
  const apart = (a: Patch, near: 0 | 1, b: Patch, far: 0 | 1) => Math.max(a.bottom[near], b.bottom[far]) - Math.min(a.top[near], b.top[far])
  strips.forEach((strip, s) => strip.forEach((_, i) => {
    if (seen[s][i]) return
    seen[s][i] = true
    const group: [slice: number, place: number][] = [[s, i]]
    for (const [at, k] of group) {
      const own = strips[at][k]
      for (const [next, near, far] of [[at - 1, 0, 1], [at, 0, 0], [at + 1, 1, 0]] as const) {
        strips[next]?.forEach((other, n) => {
          if (seen[next][n] || tones[next][n] !== tones[at][k] || apart(own, near, other, far) >= gap) return
          seen[next][n] = true
          group.push([next, n])
        })
      }
    }
    all.push(group.map(([at, k]) => strips[at][k]))
  }))
  return all
}

/** Thinner than the pen on average, and steep or short: that is where slices of a map show dashes instead of a line. */
function thinness(patches: Patch[], x: Scale, y: Scale) {
  let [left, right, top, bottom, area] = [Infinity, -Infinity, Infinity, -Infinity, 0]
  for (const p of patches) {
    const [[a, b], [c, d], [e, f]] = [p.x.map(x), p.bottom.map(y), p.top.map(y)]
    ;[left, right, top, bottom] = [Math.min(left, a), Math.max(right, b), Math.min(top, c, d, e, f), Math.max(bottom, c, d, e, f)]
    area += Math.abs((b - a) * (c - e + d - f)) / 2
  }
  const [width, height] = [right - left, bottom - top]
  const [steep, length] = [height > 4 * width, Math.hypot(width, height)]
  return { steep, thin: width < 2 || ((steep || length < 20) && area / length < 1.5) }
}

/**
 * The map as it is painted. Each slice shows another piece of a stripe that is steep and thinner than the pen, and those would
 * look like dashes. So a steep stripe is painted whole or not at all, also where thin lines cross it. What isn't painted takes
 * the color of the region next to it.
 */
export function withoutDashes({ domain, strips }: Roof, x: Scale, y: Scale): Roof {
  const pieces = new Map<Patch, Patch[]>()
  for (const group of clusters(strips, 0)) for (const p of group) pieces.set(p, group)
  const dashes = new Set<Patch>()
  for (const stripe of clusters(strips, 6 / Math.abs(y(1) - y(0)))) {
    if (stripe[0].spot.decidedBy === 'nothing') continue
    const parts = thinness(stripe, x, y).steep ? [stripe] : new Set(stripe.map((p) => pieces.get(p)!))
    for (const part of parts) if (thinness(part, x, y).thin) for (const p of part) dashes.add(p)
  }
  const isRegion = (p: Patch) => !dashes.has(p) && !p.spot.parked
  return {
    domain,
    strips: strips.map((strip) => strip.map((p, i) => {
      const near = dashes.has(p) && [strip.slice(0, i).findLast(isRegion), strip.slice(i).find(isRegion)].find((q) => q && q.spot.decidedBy !== 'nothing')
      return near ? { ...p, spot: near.spot } : p
    })),
  }
}

/** One path per colour, so neighbours of the same colour never show a gap. */
export function planePaths(roof: Roof, x: Scale, y: Scale): [Tone, string][] {
  const paths = new Map<Tone, string>()
  for (const p of roof.strips.flat()) {
    const tone = toneOf(p.spot)
    const d = `M${xy(x(p.x[0]), y(p.bottom[0]))}L${xy(x(p.x[1]), y(p.bottom[1]))}L${xy(x(p.x[1]), y(p.top[1]))}L${xy(x(p.x[0]), y(p.top[0]))}Z`
    paths.set(tone, (paths.get(tone) ?? '') + d)
  }
  return [...paths]
}

type Point = [x: number, y: number]

/** The point of a straight line that is closest to another point. */
function closest([a, b]: Point, [c, d]: Point, [e, f]: Point): Point {
  const share = clamp(((a - c) * (e - c) + (b - d) * (f - d)) / Math.max(1e-9, (e - c) ** 2 + (f - d) ** 2), 0, 1)
  return [c + (e - c) * share, d + (f - d) * share]
}

/** Along all of a line. */
const lengthOf = (line: Point[]) => line.slice(1).reduce((sum, [a, b], i) => sum + Math.hypot(a - line[i][0], b - line[i][1]), 0)
/** How wide a long, thin shape is on average, given the line around it. Too much if the shape is bent, never too little. */
function widthOf(line: Point[]) {
  const [[a, b], ...rest] = line
  // Triangle by triangle: in a line that crosses itself, the sides would cancel each other out.
  const area = rest.slice(1).reduce((sum, [x, y], i) => sum + Math.abs((rest[i][0] - a) * (y - b) - (x - a) * (rest[i][1] - b)) / 2, 0)
  return area / Math.max(1e-9, lengthOf([...line, line[0]]) / 2)
}

/**
 * The pieces of a line joined end to end, so dashes run evenly along all of it. What is smaller than the pen is left out:
 * specks, loops around a sliver, and spurs, where the line goes out and comes back almost the same way.
 * Ends up to `gap` pixels apart are joined too. With `mayEnd`, an end anywhere else goes on to the next line, if that is close.
 */
export function strokes(segments: Segment[], x: Scale, y: Scale, gap = 0, mayEnd?: (end: Point, goal?: Point) => boolean): string {
  const pieces = segments.map(([x1, y1, x2, y2]): Point[] => [[x(x1), y(y1)], [x(x2), y(y2)]])
  const touch = ([a, b]: Point, [c, d]: Point) => Math.abs(a - c) < 0.5 && Math.abs(b - d) < 0.5
  const apart = ([a, b]: Point, [c, d]: Point) => Math.hypot(a - c, b - d)
  const size = (line: Point[]) => Math.max(...([0, 1] as const).map((axis) => Math.max(...line.map((p) => p[axis])) - Math.min(...line.map((p) => p[axis]))))
  /** Whether a line goes on the way it came after a detour. At the tip of a region it goes back. */
  const goesOn = (line: Point[], i: number, j: number) => {
    const [[a, b], [c, d], [e, f], [g, h]] = [line[Math.max(0, i - 8)], line[i], line[j], line[Math.min(line.length - 1, j + 8)]]
    return (c - a) * (g - e) + (d - b) * (h - f) > 0
  }
  const withoutSpurs = (line: Point[]) => {
    for (let i = 0; i < line.length - 2; i++) {
      for (let j = Math.min(i + 12, line.length - 1); j > i + 1; j--) {
        const part = line.slice(i, j + 1)
        const length = lengthOf(part)
        // The pen is 1.8 pixels wide. Closer than that, the way out and the way back are one thick line.
        const slim = !goesOn(line, i, j) ? 1.2 : length < 24 ? 3 : 1.8
        if (widthOf(part) >= slim || length < 2 * apart(line[i], line[j]) + 1) continue
        line.splice(i + 1, j - i - 1)
        i = Math.max(-1, i - 2)
        break
      }
    }
    return line
  }
  const lines: Point[][] = []
  while (pieces.length) {
    const line = pieces.pop()!
    for (;;) {
      // The closest one, not the first that touches: a piece can be so short that the one after it touches as well.
      let [least, next, side] = [0.5, -1, 0]
      const ends = [line[line.length - 1], line[0]]
      // From the back, where its neighbors are.
      for (let i = pieces.length - 1; i >= 0 && least > 0; i--) {
        for (let n = 0; n < 4; n++) {
          const far = apart(ends[n >> 1], pieces[i][n & 1])
          if (far < least) [least, next, side] = [far, i, n]
        }
      }
      if (next < 0) break
      const [piece] = pieces.splice(next, 1)
      const beyond = piece[side & 1 ? 0 : 1]
      if (side < 2) line.push(beyond)
      else line.unshift(beyond)
    }
    const sliver = touch(line[0], line[line.length - 1]) && widthOf(line) < 3
    if (size(line) > 3 && !sliver) lines.push(withoutSpurs(line))
  }
  while (gap) {
    // The closest ends first, so that a short piece isn't joined back to front.
    let [least, one, other, turnOne, turnOther] = [Infinity, 0, 0, false, false]
    lines.forEach((a, i) => lines.slice(0, i).forEach((b, j) => {
      for (const [turnA, turnB] of [[false, false], [false, true], [true, false], [true, true]]) {
        const far = apart(a[turnA ? 0 : a.length - 1], b[turnB ? b.length - 1 : 0])
        if (far < least) [least, one, other, turnOne, turnOther] = [far, i, j, turnA, turnB]
      }
    }))
    if (least > gap) break
    const [a, b] = [lines[one], lines[other]]
    if (turnOne) a.reverse()
    if (turnOther) b.reverse()
    a.push(...b)
    lines.splice(other, 1)
  }
  // A short piece is a crumb if there is a longer one. Alone, it is all there is of the line.
  const longest = Math.max(...lines.map(size))
  const drawn = lines.filter((line) => size(line) > 7 || size(line) === longest).map(withoutSpurs)
  /** Where a line that stops in the open meets the next one: close by, and rather straight ahead than around a corner. */
  const onward = (line: Point[]): Point | null => {
    const end = line[line.length - 1]
    /** The last point at least this far back along the line. */
    const back = (length: number) => {
      let k = line.length - 1
      for (let gone = 0; k > 0 && gone < length; k--) gone += apart(line[k], line[k - 1])
      return k
    }
    const [from, came] = [line[back(4)], apart(line[back(4)], end)]
    let [goal, least]: [Point | null, number] = [null, Infinity]
    for (const other of drawn) {
      // On the line itself, only where it comes back around.
      for (let i = 0; i < (other === line ? back(4 * NARROW) : other.length - 1); i++) {
        const point = closest(end, other[i], other[i + 1])
        const far = apart(end, point)
        if (far < 0.5) return null
        const ahead = ((end[0] - from[0]) * (point[0] - end[0]) + (end[1] - from[1]) * (point[1] - end[1])) / Math.max(1e-9, came * far)
        if (far < 1.5 * NARROW && far * (3 - ahead) < least) [goal, least] = [point, far * (3 - ahead)]
      }
    }
    if (!goal) return null
    // Never back over its own tip: right after a corner, that way leads through the region the line goes around. The last pixel tells.
    // Judged by the last four, the outline of a thin peak would stay open: one of its sides runs back along the other.
    const tip = line[back(1)]
    const straight = (end[0] - tip[0]) * (goal[0] - end[0]) + (end[1] - tip[1]) * (goal[1] - end[1])
    return straight < -0.5 * apart(tip, end) * apart(end, goal) ? null : goal
  }
  // Where a region gets too narrow for an outline, it ends a few pixels before the next line. The two would look torn apart.
  if (mayEnd) for (const line of [...drawn, ...drawn]) {
    line.reverse()
    const end = line[line.length - 1]
    const goal = mayEnd(end) ? null : onward(line)
    if (goal && !mayEnd(end, goal)) line.push(goal)
  }
  return drawn.map((line) => polyline(line)).join('')
}

/**
 * Whether an outline may end at a point of the map: at its edge, and beside the part where no loan works, which has none.
 * With a goal, whether it had better end there than go on to it: halfway lies a region wide enough for an outline of its own, and the line would part it.
 */
export function mayEnd(roof: Roof, x: Scale, y: Scale): (end: Point, goal?: Point) => boolean {
  const { income: [low, high], cash: [none, most] } = roof.domain
  const [left, right, bottom, top] = [x(low), x(high), y(none), y(most)]
  const rule = (px: number, py: number) =>
    planeAt(roof, low + ((px - left) / (right - left)) * (high - low), none + ((py - bottom) / (top - bottom)) * (most - none))?.spot.decidedBy ?? 'nothing'
  const parts = ([a, b]: Point, [c, d]: Point) => {
    const [px, py] = [(a + c) / 2, (b + d) / 2]
    const around = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4)
    return around.every((turn) => rule(px + (Math.cos(turn) * NARROW) / 2, py + (Math.sin(turn) * NARROW) / 2) === rule(px, py))
  }
  return ([px, py], goal) => (goal ? parts([px, py], goal) : px < left + 2 || px > right - 2 || py < top + 2 || py > bottom - 2
    || [-3, 0, 3].some((dx) => [-3, 0, 3].some((dy) => rule(px + dx, py + dy) === 'nothing')))
}

/** The plane at one point on the map. */
export function planeAt(roof: Roof, income: number, cash: number): Patch | null {
  const strip = roof.strips.find((s) => s.length > 0 && income >= s[0].x[0] && income <= s[0].x[1])
  if (!strip) return null
  const [x0, x1] = strip[0].x
  const t = x1 > x0 ? (income - x0) / (x1 - x0) : 0
  return strip.find((p) => cash <= p.top[0] + (p.top[1] - p.top[0]) * t) ?? strip[strip.length - 1]
}

/** How much of the sheet each rule covers, in square pixels, leaving out the thin seams. */
export function coverage(roof: Roof, x: Scale, y: Scale): Map<Decider, number> {
  const out = new Map<Decider, number>()
  for (const p of roof.strips.flat()) {
    if (p.spot.parked) continue
    const height = (y(p.bottom[0]) - y(p.top[0]) + y(p.bottom[1]) - y(p.top[1])) / 2
    out.set(p.spot.decidedBy, (out.get(p.spot.decidedBy) ?? 0) + (x(p.x[1]) - x(p.x[0])) * height)
  }
  return out
}

/** A price that is only short by a rounding error is reached. */
const NEARLY = 0.005

/**
 * The edge of all the mixes that reach a price. `contour` follows it through the planes. Where the price jumps,
 * or holds still over a whole region, that edge runs between two planes instead.
 */
export function reachLine(roof: Roof, price: number): Segment[] {
  const least = price - NEARLY
  const out = contour(roof, least)
  /** Two planes meet along a line, with these prices at both ends of it: adds the part where only one of them gets there. */
  const seam = ([x0, y0, x1, y1]: Segment, a: [number, number], b: [number, number]) => {
    if ([...a, ...b].every((p) => p < least) || [...a, ...b].every((p) => p >= least)) return
    const cuts = [a, b].filter(([p, q]) => p < least !== q < least).map(([p, q]) => (least - p) / (q - p))
    const ends = [0, ...cuts.sort((p, q) => p - q), 1]
    for (let i = 1; i < ends.length; i++) {
      const [from, to] = [ends[i - 1], ends[i]]
      const [pa, pb] = [a, b].map(([p, q]) => p + ((q - p) * (from + to)) / 2)
      if (to > from && pa < least !== pb < least) out.push([x0 + (x1 - x0) * from, y0 + (y1 - y0) * from, x0 + (x1 - x0) * to, y0 + (y1 - y0) * to])
    }
  }
  const priceAt = (p: Patch, side: 0 | 1, cash: number) =>
    p.priceBottom[side] + (p.priceTop[side] - p.priceBottom[side]) * ((cash - p.bottom[side]) / (p.top[side] - p.bottom[side]))
  roof.strips.forEach((strip, s) => {
    for (let i = 1; i < strip.length; i++) seam([strip[i].x[0], strip[i].bottom[0], strip[i].x[1], strip[i].bottom[1]], strip[i - 1].priceTop, strip[i].priceBottom)
    const next = roof.strips[s + 1] ?? []
    for (let i = 0, j = 0; i < strip.length && j < next.length;) {
      const [a, b] = [strip[i], next[j]]
      const [from, to] = [Math.max(a.bottom[1], b.bottom[0]), Math.min(a.top[1], b.top[0])]
      if (to > from) seam([b.x[0], from, b.x[0], to], [priceAt(a, 1, from), priceAt(a, 1, to)], [priceAt(b, 0, from), priceAt(b, 0, to)])
      if (a.top[1] < b.top[0]) i++
      else j++
    }
  })
  return out
}

/**
 * Where that line leaves the map: at the top edge (as income) and at the right edge (as cash). Past a jump
 * larger than `cliff` homes cost much more, so there it doesn't count.
 */
export function edgeCrossings(roof: Roof, price: number, cliff = Infinity): { top: number | null; right: number | null } {
  const least = price - NEARLY
  /** The points along an edge in order, two for each plane. */
  const first = (points: [at: number, price: number][]) => {
    for (let i = 1; i < points.length; i++) {
      const [[a, pa], [b, pb]] = [points[i - 1], points[i]]
      if (pa < least !== pb < least && (b > a || Math.abs(pb - pa) <= cliff)) return a + ((least - pa) / (pb - pa)) * (b - a)
    }
    return null
  }
  return {
    top: first(roof.strips.map((strip) => strip[strip.length - 1]).flatMap((p) => [[p.x[0], p.priceTop[0]], [p.x[1], p.priceTop[1]]])),
    right: first(roof.strips[roof.strips.length - 1].flatMap((p) => [[p.bottom[1], p.priceBottom[1]], [p.top[1], p.priceTop[1]]])),
  }
}

export interface LabelSpot {
  decidedBy: Decider
  x: number
  y: number
  tone: Tone
  /** Pixels to the nearest thing it has to keep clear of. */
  room: number
}

/**
 * A place to print each region's name: the spot with the most room around it that a label of this size
 * fits in, clear of the pin and the given lines. A region too small for its name gets none.
 * A name may cross a `faint` line, but only where every clear spot is much tighter. The margins along the
 * top and the right of the map are for whatever is printed there.
 */
export function regionLabels(
  roof: Roof, size: { width: number; height: number }, sizeOf: (decidedBy: Decider) => { width: number; height: number },
  pin: { income: number; cash: number }, lines: Segment[] = [], marginOf = (_: Decider) => ({ top: 0, right: 0 }), faint: Segment[] = [],
): LabelSpot[] {
  const [i0, i1] = roof.domain.income
  const [c0, c1] = roof.domain.cash
  const COLS = 44
  const ROWS = 30
  const cw = size.width / COLS
  const ch = size.height / ROWS
  const cells: (Patch | null)[][] = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLS }, (_, c) =>
    planeAt(roof, i0 + ((c + 0.5) / COLS) * (i1 - i0), c1 - ((r + 0.5) / ROWS) * (c1 - c0))))
  // The lines as points a few pixels apart.
  const px = (income: number) => ((income - i0) / (i1 - i0)) * size.width
  const py = (cash: number) => (1 - (cash - c0) / (c1 - c0)) * size.height
  const dotted = ([a, b, c, d]: Segment) => {
    const n = Math.max(1, Math.ceil(Math.hypot(px(c) - px(a), py(d) - py(b)) / 8))
    return Array.from({ length: n + 1 }, (_, i): [number, number] => [px(a + ((c - a) * i) / n), py(b + ((d - b) * i) / n)])
  }
  const [dots, faintDots] = [lines.flatMap(dotted), faint.flatMap(dotted)]

  const out: LabelSpot[] = []
  for (const decidedBy of ['income', 'cash', 'loanLimit', 'down', 'nothing'] as const) {
    const [label, margin] = [sizeOf(decidedBy), marginOf(decidedBy)]
    const halfW = Math.ceil(label.width / 2 / cw)
    const halfH = Math.ceil(label.height / 2 / ch)
    // Thin seams inside the income planes don't count as leaving the region.
    const inside = (p: Patch | null) => p !== null && (p.spot.decidedBy === decidedBy ? !p.spot.parked : p.spot.parked && decidedBy === 'income')
    const spots: (LabelSpot & { rank: number })[] = []
    for (let r = halfH; r < ROWS - halfH; r++) {
      for (let c = halfW; c < COLS - halfW; c++) {
        const here = cells[r][c]
        if (!here || here.spot.parked || !inside(here)) continue
        let room = Infinity
        for (let rr = 0; rr < ROWS && room > 0; rr++) {
          for (let cc = 0; cc < COLS; cc++) {
            if (inside(cells[rr][cc])) continue
            const dx = Math.max(0, Math.abs(cc - c) - halfW) * cw
            const dy = Math.max(0, Math.abs(rr - r) - halfH) * ch
            room = Math.min(room, Math.hypot(dx, dy))
            if (room === 0) break
          }
        }
        if (room === 0) continue
        const x = (c + 0.5) * cw
        const y = (r + 0.5) * ch
        const away = ([a, b]: [number, number]) => Math.hypot(Math.max(0, Math.abs(x - a) - label.width / 2), Math.max(0, Math.abs(y - b) - label.height / 2))
        const toPin = away([px(pin.income), py(pin.cash)])
        const toLine = dots.reduce((least, dot) => Math.min(least, away(dot)), Infinity)
        if (toPin < 30 || toLine < 9) continue
        const sides = [x - label.width / 2, size.width - margin.right - x - label.width / 2, y - margin.top - label.height / 2, size.height - y - label.height / 2]
        if (Math.min(...sides) < 4) continue
        room = Math.min(room, toPin, toLine * 2, ...sides)
        spots.push({ decidedBy, x, y, room, tone: toneOf(here.spot), rank: faintDots.some((dot) => away(dot) < 6) ? room / 4 : room })
      }
    }
    // The grid steps over bands thinner than a cell, so the best spots are looked at closely, every three pixels, down to
    // the first that is one rule all the way through. All of them look at the same points, so whatever rules out one spot
    // rules out every spot that covers it, whichever is tried first.
    const FINE = 3
    const strange: [column: number, row: number][] = []
    const span = (middle: number, length: number) => [Math.floor((middle - length / 2) / FINE), Math.ceil((middle + length / 2) / FINE)]
    const pure = (s: LabelSpot) => {
      const [[left, right], [top, bottom]] = [span(s.x, label.width), span(s.y, label.height)]
      if (strange.some(([column, row]) => column >= left && column <= right && row >= top && row <= bottom)) return false
      for (let column = left; column <= right; column++) for (let row = top; row <= bottom; row++) {
        if (inside(planeAt(roof, i0 + ((column * FINE) / size.width) * (i1 - i0), c1 - ((row * FINE) / size.height) * (c1 - c0)))) continue
        strange.push([column, row])
        return false
      }
      return true
    }
    const best = spots.sort((a, b) => b.rank - a.rank).find(pure)
    if (best) out.push({ decidedBy, x: best.x, y: best.y, room: best.room, tone: best.tone })
  }
  return out
}

/** One stretch of an elevation: the price line over it, and the rule that decides there. */
export interface Stretch {
  tone: Tone
  points: [value: number, price: number][]
}

export const stretches = (runs: Run[]): Stretch[] =>
  runs.map((r) => ({ tone: toneOf(r.spot), points: [[r.from, r.priceFrom], [r.to, r.priceTo]] }))

/** A stretch of the side view along which each dollar saved adds about the same. */
interface Leg {
  from: number
  to: number
  priceFrom: number
  priceTo: number
}

const width = (l: Leg) => l.to - l.from
/** Dollars of price for every dollar saved, on average over the stretch. */
const rate = (l: Leg) => (l.to > l.from ? (l.priceTo - l.priceFrom) / (l.to - l.from) : 0)
const apart = (a: Leg, b: Leg) => Math.abs(rate(a) - rate(b))

/** The line as a few straight stretches, from where there is a price. Bends too short to see are averaged into the neighbour most like them. */
function legs(runs: Run[]): Leg[] {
  const out: Leg[] = runs.filter((r) => r.spot.decidedBy !== 'nothing').map(({ from, to, priceFrom, priceTo }) => ({ from, to, priceFrom, priceTo }))
  const least = Math.max(3_000, (runs[runs.length - 1].to - runs[0].from) / 50)
  // Too short to see and with nothing before it. With a loan that needs nothing down, a few dollars open the whole price.
  while (out.length > 1 && width(out[0]) < least) out.shift()
  const join = (i: number) => {
    const [a, b] = out.slice(i, i + 2)
    out.splice(i, 2, { from: a.from, to: b.to, priceFrom: a.priceFrom, priceTo: b.priceTo })
  }
  for (;;) {
    const twin = out.findIndex((l, i) => i > 0 && apart(out[i - 1], l) <= Math.max(0.35, 0.15 * Math.max(rate(out[i - 1]), rate(l))))
    if (twin > 0) { join(twin - 1); continue }
    const k = out.reduce((thin, l, i) => (width(l) < width(out[thin]) ? i : thin), 0)
    if (out.length < 2 || width(out[k]) >= least) return out
    join(k > 0 && (k === out.length - 1 || apart(out[k - 1], out[k]) <= apart(out[k + 1], out[k])) ? k - 1 : k)
  }
}

/** "$11", "$3.25", "$1.05", "90 cents" */
function perDollar(n: number): string {
  const step = n >= 10 ? 100 : n >= 3 ? 25 : 5
  const cents = Math.round((n * 100) / step) * step
  return cents < 100 ? `${cents} cents` : `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`
}

const round = (n: number) => usd(Math.round(n / 1_000) * 1_000)

/** Where more income stops raising the price, and where it lowers it because a loan or a tax break has an income ceiling. */
function aboutIncome(front: Run[], ceilings: IncomeCeiling[]): string {
  const rises = (r: Run) => r.priceTo > r.priceFrom + 1
  // Back from the end of the axis for as long as nothing further on is higher.
  let i = front.length - 1
  while (i > 0 && !rises(front[i - 1]) && front[i].priceFrom < front[i - 1].priceTo + 1) i--
  const { spot } = front[front.length - 1]
  const helps = spot.decidedBy === 'cash' && !spot.parked && !rises(front[front.length - 1]) && front[i].from > 0 ? front[i].from : null
  const near = (a: number, b: number) => Math.abs(a - b) < 500
  // Each drop belongs to the ceiling closest to it: two of them can lie within a few hundred dollars.
  const falls = front.filter((r, k) => k > 0 && r.priceFrom < front[k - 1].priceTo - 1_000).map((r) => r.from)
  const drop = ceilings.find(({ line }) => falls.some((at) => near(at, line) && ceilings.every((other) => Math.abs(at - line) <= Math.abs(at - other.line))))
  const ends = drop && `${usd(drop.line)}${helps === null || helps > drop.line - 500 ? ' of income' : ''}, ${drop.what} ${drop.what === 'the USDA loan' ? 'closes' : 'ends'} and the price drops.`
  if (helps === null) return ends ? `Past ${ends}` : ''
  const only = `Past ${round(helps)} of income, only more cash helps.`
  if (!drop) return only
  return near(helps, drop.line) ? `Past ${ends} After that, only more cash helps.` : helps < drop.line ? `${only} Past ${ends}` : `Past ${ends} ${only}`
}

/** What the front and side views show, in words. Rounded, because these are for reading. */
export function insights(front: Run[], side: Run[], cash: number, ceilings: IncomeCeiling[]): string[] {
  const out = [aboutIncome(front, ceilings)].filter(Boolean)
  // Where saving stops paying off as well as it did: the next such bend ahead of the buyer, or else the last one behind.
  const line = legs(side)
  const bends = line.map((_, i) => i).filter((i) => i < line.length - 1 && rate(line[i]) > 0.05 && rate(line[i]) > rate(line[i + 1]) * 2)
  const at = bends.find((i) => line[i].to > cash + 3_000) ?? bends[bends.length - 1]
  if (at !== undefined) {
    const [whole, after, later] = line.slice(at)
    // From inside a stretch, only the rest of it is still to come.
    const here = side.find((r) => cash >= r.from && cash < r.to)
    const inside = here !== undefined && cash > whole.from && cash < whole.to - 3_000
    const before = inside ? { ...whole, from: cash, priceFrom: here.priceFrom + ((cash - here.from) / (here.to - here.from)) * (here.priceTo - here.priceFrom) } : whole
    const start = side.find((r) => r.spot.decidedBy !== 'nothing')!.from
    const stretch = cash < whole.from ? `Between ${round(before.from)} and ${round(before.to)} saved, each dollar`
      : inside ? `Until ${round(before.to)} is saved, each dollar`
        : `${before.from === start ? 'Up' : `From ${round(before.from)}`} to ${round(before.to)}, each dollar saved`
    out.push(`${stretch} adds about ${perDollar(rate(before))} of price. ${later ? `From there to ${round(after.to)}` : 'After that'}, ${rate(after) < 0.025 ? 'nothing' : `about ${perDollar(rate(after))}`}.`)
  }
  return out
}
