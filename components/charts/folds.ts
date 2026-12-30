import type { Decider, Roof, Segment } from '@/engine'
import type { Scale } from './scale'

/** A region narrower than this, in pixels, gets no outline: lines on both sides would hide it. */
export const NARROW = 9

/** One region in a slice of the map. */
interface Layer {
  rule: Decider
  /** Holding at 20% down, for example. Such a plane is nearly always a line already, and lines have no outline. */
  seam: boolean
  /** Cash at the lower and the upper edge, on the left and the right side of the slice. */
  bottom: [number, number]
  top: [number, number]
  narrow: boolean
}

/** Which slice, and which of its layers from the bottom. */
type At = [slice: number, layer: number]

const mid = ([a, b]: [number, number]) => (a + b) / 2
const alike = (a: Layer, b: Layer) => a.seam === b.seam && a.rule === b.rule
const sum = <T,>(all: T[], of: (one: T) => number) => all.reduce((total, one) => total + of(one), 0)

/** Layers of the same region on top of each other are one. So are two with a layer between them that `parts` nothing. */
function joined(layers: Layer[], parts: (between: Layer) => boolean = () => true): Layer[] {
  const out: Layer[] = []
  for (const next of layers) {
    const [last, before] = [out[out.length - 1], out[out.length - 2]]
    if (last && alike(last, next)) last.top = next.top
    else if (last && !parts(last) && before && alike(before, next)) { out.pop(); before.top = next.top }
    else out.push(next)
  }
  return out
}

/** How wide the regions are at every layer, and which layers hang together. `wide` is the width of each slice. */
function survey(slices: Layer[][], wide: number[], y: Scale, narrowest: number) {
  const layer = ([s, i]: At) => slices[s][i]
  const tall = (l: Layer) => y(mid(l.bottom)) - y(mid(l.top))
  const area = (at: At) => tall(layer(at)) * wide[at[0]]

  /** How far a region goes on to one side from the middle of a layer, in pixels. A seam counts if the region goes on behind it. */
  const reach = (at: At, side: 1 | -1) => {
    const own = layer(at)
    const cash = mid([mid(own.bottom), mid(own.top)])
    const [near, far] = side > 0 ? [0, 1] as const : [1, 0] as const
    /** The share of a slice after which this height is no longer in the layer. */
    const leaves = ({ bottom, top }: Layer) => Math.min(1,
      bottom[far] > cash ? (cash - bottom[near]) / (bottom[far] - bottom[near]) : 1,
      top[far] < cash ? (cash - top[near]) / (top[far] - top[near]) : 1)
    let share = leaves(own)
    let [length, seam] = [wide[at[0]] * Math.max(0, share - 0.5), 0]
    for (let s = at[0] + side; share === 1 && length + seam < 6 * narrowest; s += side) {
      const next = slices[s]?.find((l) => cash >= l.bottom[near] && cash <= l.top[near] && (l.seam || alike(l, own)))
      if (!next) break
      share = leaves(next)
      if (next.seam && !own.seam) seam += wide[s] * share
      else [length, seam] = [length + seam + wide[s] * share, 0]
    }
    return length
  }
  const along = (at: At) => reach(at, 1) + reach(at, -1)
  /** Straight across. For a stripe at any angle, that follows from how far it goes upward and sideways. */
  const across = (at: At) => {
    const [up, side] = [tall(layer(at)), along(at)]
    return side >= 6 * narrowest ? up : (up * side) / Math.max(1e-9, Math.hypot(up, side))
  }

  /** Where two neighboring slices touch, layer by layer. */
  const contacts = slices.map((layers, s) => (slices[s - 1] ?? []).flatMap((a, i) => layers.flatMap((b, j) => {
    const [from, to] = [Math.max(a.bottom[1], b.bottom[0]), Math.min(a.top[1], b.top[0])]
    return to > from ? [{ i, j, from, to }] : []
  })))
  /** The layers of the same region that touch one from the side. */
  const beside = (at: At) => {
    const [s, i] = at
    return [
      ...contacts[s].filter((c) => c.j === i).map((c): At => [s - 1, c.i]),
      ...(contacts[s + 1] ?? []).filter((c) => c.i === i).map((c): At => [s + 1, c.j]),
    ].filter((next) => alike(layer(next), layer(at)))
  }
  /** Every group of layers that hang together, as far as `only` picks them. */
  const groups = (only: (l: Layer) => boolean) => {
    const seen = new Set<Layer>()
    return slices.flatMap((layers, s) => layers.flatMap((l, i): At[][] => {
      if (seen.has(l) || !only(l)) return []
      const parts: At[] = [[s, i]]
      seen.add(l)
      for (const part of parts) {
        for (const next of beside(part)) {
          if (seen.has(layer(next)) || !only(layer(next))) continue
          seen.add(layer(next))
          parts.push(next)
        }
      }
      return [parts]
    }))
  }
  return { layer, tall, area, along, across, contacts, beside, groups }
}

/**
 * Where the deciding rule changes, as lines to draw. Regions wide enough for an outline get one. Everything narrower
 * belongs to the region it runs through, so that each border is one line, however many thin stripes run along it.
 */
export function folds(roof: Roof, x: Scale, y: Scale, narrowest = NARROW): Segment[] {
  const wide = roof.strips.map(([p]) => x(p.x[1]) - x(p.x[0]))
  const planes = roof.strips.map((strip) =>
    joined(strip.map(({ spot, bottom, top }) => ({ rule: spot.decidedBy, seam: spot.parked, bottom, top, narrow: false }))))
  const first = survey(planes, wide, y, narrowest)
  // A few seams are wide enough to be regions, nearly all along.
  for (const seam of first.groups((l) => l.seam)) {
    const isWide = sum(seam, (at) => (first.across(at) < narrowest ? 0 : first.area(at))) > 0.8 * sum(seam, first.area)
    if (isWide) for (const at of seam) first.layer(at).seam = false
  }
  // A seam doesn't part a region, and neither does a line too thin to see. With a down payment typed in dollars there can be many of those.
  const slices = planes.map((layers) => joined(layers, (l) => !l.seam && !(l.rule === 'down' && y(mid(l.bottom)) - y(mid(l.top)) < 1)))
  const { layer, tall, area, along, across, contacts, beside, groups } = survey(slices, wide, y, narrowest)
  const isRegion = (l: Layer) => !l.seam && l.rule !== 'nothing'
  slices.forEach((layers, s) => layers.forEach((l, i) => { l.narrow = l.seam || (isRegion(l) && across([s, i]) < narrowest) }))

  // Where a region narrows to an arm, the whole arm has an outline or none of it, or the outline would come and go along one
  // that is just about wide enough. It has one if it is wide enough on average, or a corner that isn't too long.
  const arms = groups((l) => isRegion(l) && l.narrow).filter((arm) => arm.some((at) => beside(at).some((next) => !layer(next).narrow)))
  for (const arm of arms) {
    const all = Math.max(1e-9, sum(arm, area))
    const width = Math.max(1e-9, sum(arm, (at) => area(at) * across(at)) / all)
    const isCorner = width >= 0.6 * narrowest && all / width <= 6 * narrowest
    if (isCorner || width >= 0.75 * narrowest) for (const at of arm) layer(at).narrow = false
  }
  // A region that is mostly too narrow has no outline at all.
  for (const region of groups(isRegion)) {
    if (sum(region, (at) => (layer(at).narrow ? 1 : -1) * area(at)) > 0) for (const at of region) layer(at).narrow = true
  }

  /** How thick a stripe is from here on, all its slices together. The border is always at the first of them. */
  const thickness = (line: { l: Layer; size: number }[], own: number) => {
    let end = own + 1
    while (end < line.length && alike(line[end].l, line[own].l)) end++
    return sum(line.slice(own, end), ({ size }) => size)
  }
  /**
   * Whose a narrow layer is. Looks across it both ways, to the next regions with an outline. Between those two runs one
   * border, where it leaves the least of the wrong color on either side. A stripe of a third color is the border itself, and
   * is nobody's (null), unless it is too thin to be seen. Undefined if there is nothing to go by on one side.
   */
  const between = (line: { l: Layer; size: number }[], own: number): Decider | null | undefined => {
    let [from, to] = [own, own]
    while (line[from]?.l.narrow) from--
    while (line[to]?.l.narrow) to++
    const [before, after] = [line[from]?.l.rule, line[to]?.l.rule]
    if (!before || !after || before === 'nothing' || after === 'nothing') return undefined
    if (before === after) return before
    const stripes = line.slice(from + 1, to)
    // A seam that rises from its own region runs through the other one.
    const wrong = ({ l, size }: { l: Layer; size: number }, rule: Decider) => (l.seam ? (l.rule === rule ? 1e-6 : 0) : l.rule === rule ? 0 : size)
    const costs = Array.from({ length: stripes.length + 1 }, (_, k) => stripes.reduce((total, stripe, i) => total + wrong(stripe, i < k ? before : after), 0))
    // Of two places about as good it always takes the first, or the border would jump to and fro.
    const slack = stripes.some(({ l }) => l.seam) ? 0 : 1
    const border = costs.findIndex((cost) => cost <= Math.min(...costs) + slack)
    const place = own - from - 1
    const third = !line[own].l.seam && line[own].l.rule !== before && line[own].l.rule !== after
    if (third && (place === border || place === border - 1) && thickness(line, own) >= 1) return null
    return place < border ? before : after
  }
  /** What is left of a region at a ragged edge, less than 3 pixels from the part that has the outline. */
  const isRim = ([s, i]: At) => ([-1, 1] as const).some((side) => {
    const own = slices[s][i]
    const cash = mid([mid(own.bottom), mid(own.top)])
    for (let t = s + side, far = 0; slices[t] && far < 3; far += wide[t], t += side) {
      const next = slices[t].find((l) => cash <= mid(l.top))
      if (!next || !alike(next, own)) return false
      if (!next.narrow) return true
    }
    return false
  })
  // All but upright, like the thin stripes where the loan limit decides. Other borders only slope: for well-paid buyers with little
  // saved they climb 4 to 6 pixels for each one sideways. If that counted as upright, slices beside each other would be looked at in
  // two ways, and the line would get hooks.
  const steep = slices.map((layers, s) => layers.map((l, i) => l.narrow && tall(l) > (l.rule === 'loanLimit' ? 4 : 14) * along([s, i])))
  const owners = slices.map((layers, s) => layers.map((l, i) => {
    if (!l.narrow) return l.rule === 'nothing' ? null : l.rule
    if (steep[s][i]) return undefined
    const rule = between(layers.map((k) => ({ l: k, size: tall(k) })), i)
    return rule === null && isRim([s, i]) ? l.rule : rule
  }))
  // A stripe cut off by the edge of the map, or by "no loan works", goes on as it began.
  const known = owners.flatMap((column, s) => column.flatMap((rule, i): At[] => (rule === undefined ? [] : [[s, i]])))
  for (const at of known) {
    for (const [s, i] of beside(at)) {
      if (owners[s][i] !== undefined || steep[s][i]) continue
      owners[s][i] = owners[at[0]][at[1]]
      known.push([s, i])
    }
  }
  /** Whose a layer is at some height. A steep stripe can run through more than one region, and is looked across sideways. */
  const owner = ([s, i]: At, cash: number): Decider | null => {
    if (!steep[s][i]) return owners[s][i] ?? null
    const sideways = (side: 1 | -1) => {
      const found: { l: Layer; size: number }[] = []
      for (let t = s + side; slices[t] && (!found.length || found[found.length - 1].l.narrow); t += side) {
        found.push({ l: slices[t].find((l) => cash <= mid(l.top)) ?? slices[t][slices[t].length - 1], size: wide[t] })
      }
      return found
    }
    const [left, right] = [sideways(-1).reverse(), sideways(1)]
    return between([...left, { l: slices[s][i], size: wide[s] }, ...right], left.length) ?? null
  }

  const out: Segment[] = []
  const differ = (a: Decider | null, b: Decider | null) => a !== null && b !== null && a !== b
  /** An edge beside a steep stripe, as far as it parts two owners. The stripe can change hands on its way up, so this looks every two pixels. */
  const follow = (a: At, b: At, [x0, from]: [number, number], [x1, to]: [number, number]) => {
    const pieces = Math.max(1, Math.ceil(Math.abs(y(from) - y(to)) / 2))
    const point = (k: number): [number, number] => [x0 + ((x1 - x0) * k) / pieces, from + ((to - from) * k) / pieces]
    for (let k = 0, start = -1; k <= pieces; k++) {
      const cash = from + ((to - from) * (k + 0.5)) / pieces
      const parts = k < pieces && differ(owner(a, cash), owner(b, cash))
      if (parts && start < 0) start = k
      if (parts || start < 0) continue
      out.push([...point(start), ...point(k)])
      start = -1
    }
  }
  const { cash: [none, most] } = roof.domain
  const nearby = (narrowest * (most - none)) / (y(none) - y(most))
  slices.forEach((layers, s) => {
    const [x0, x1] = roof.strips[s][0].x
    layers.slice(1).forEach((upper, i) => {
      if ((steep[s][i] || steep[s][i + 1]) && Math.abs(y(upper.bottom[0]) - y(upper.bottom[1])) > 2) {
        follow([s, i], [s, i + 1], [x0, upper.bottom[0]], [x1, upper.bottom[1]])
        return
      }
      const [lower, edge] = [layers[i], mid(upper.bottom)]
      const [below, above] = [edge - Math.min(edge - mid(lower.bottom), nearby) / 2, edge + Math.min(mid(upper.top) - edge, nearby) / 2]
      if (differ(owner([s, i], below), owner([s, i + 1], above))) out.push([x0, upper.bottom[0], x1, upper.bottom[1]])
    })
    // A fold too steep to follow within a slice shows up as a step between two of them.
    for (const { i, j, from, to } of contacts[s]) {
      if (steep[s - 1][i] || steep[s][j]) follow([s - 1, i], [s, j], [x0, from], [x0, to])
      else if (differ(owner([s - 1, i], (from + to) / 2), owner([s, j], (from + to) / 2))) out.push([x0, from, x0, to])
    }
  })
  return out
}
