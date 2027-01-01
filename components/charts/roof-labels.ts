import { usdShort, type Roof, type Run, type Segment } from '@/engine'
import { edgeCrossings, planeAt, toneOf } from './roof-geometry'
import { besideLine, clamp, type Scale } from './scale'

/** Where the small labels go: prices along the edges of the plan, the name of the dashed line, and on a phone the prices in the front view. */

export interface Frame { left: number; top: number; width: number; height: number }
export interface EdgeLabel { x: number; y: number; half: number; tone: string; text: string }
interface Box { x0: number; x1: number; y0: number; y1: number }

interface Lines {
  /** Prices with a thin line, from the lowest up. */
  levels: number[]
  price: number
  homePrice: number | null
  /** The lines drawn at the buyer's price and at the home's. Nothing may be printed on them. */
  solid: Segment[]
  dashed: Segment[]
}

const grow = ({ x0, x1, y0, y1 }: Box, dx: number, dy: number): Box => ({ x0: x0 - dx, x1: x1 + dx, y0: y0 - dy, y1: y1 + dy })
const overlap = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/** Whether a straight line runs through a box. */
function through({ x0, x1, y0, y1 }: Box, [ax, ay, bx, by]: Segment): boolean {
  // The part of the line that is inside, as a stretch of 0 to 1 along it.
  let [from, to] = [0, 1]
  for (const [a, b, low, high] of [[ax, bx, x0, x1], [ay, by, y0, y1]]) {
    if (a === b) {
      if (a <= low || a >= high) return false
      continue
    }
    const [p, q] = [(low - a) / (b - a), (high - a) / (b - a)]
    from = Math.max(from, Math.min(p, q))
    to = Math.min(to, Math.max(p, q))
  }
  return from < to
}

/**
 * A phone has no margin beside the front view, so each price stands on its own line there, as far left as the curve
 * and the dotted line that drops from the house leave room.
 */
export function frontPrices(runs: Run[], prices: number[], x: Scale, rise: Scale, pin: { x: number; price: number }, fontSize: number) {
  const curve = runs.flatMap(({ from, to, priceFrom, priceTo }) => {
    const steps = Math.ceil((x(to) - x(from)) / 2) || 1
    return Array.from({ length: steps + 1 }, (_, i): [number, number] => [x(from + ((to - from) * i) / steps), rise(priceFrom + ((priceTo - priceFrom) * i) / steps)])
  })
  const taken: Box[] = [{ x0: pin.x - 10, x1: pin.x + 10, y0: -Infinity, y1: rise(pin.price) + 10 }]
  return prices.map((v) => {
    const text = usdShort(v)
    const [width, height] = [4 + text.length * fontSize * 0.58, fontSize * 0.72]
    const spot = besideLine(curve, rise(v), { width, height }, taken) ?? { x: curve[0][0], above: true }
    const y = rise(v) + (spot.above ? -4 : 5 + height)
    taken.push({ x0: spot.x, x1: spot.x + width, y0: y - height, y1: y })
    return { text, x: spot.x + 4, y, width: width - 4, height, inside: !spot.above }
  })
}

export function edgeLabels(roof: Roof, { left, top, width, height }: Frame, { levels, price, homePrice, solid, dashed }: Lines, pin: { x: number; y: number }, narrow: boolean) {
  const [right, bottom] = [left + width, top + height]
  const [maxIncome, maxCash] = [roof.domain.income[1], roof.domain.cash[1]]
  const x = (income: number) => left + (income / maxIncome) * width
  const y = (cash: number) => bottom - (cash / maxCash) * height
  const under = (px: number, py: number) =>
    planeAt(roof, clamp(((px - left) / width) * maxIncome, 0, maxIncome * 0.999), clamp(((bottom - py) / height) * maxCash, 0, maxCash * 0.999))?.spot
  const lines = [...solid, ...dashed].map(([a, b, c, d]): Segment => [x(a), y(b), x(c), y(d)])
  const taken: Box[] = [{ x0: pin.x - 20, x1: pin.x + 20, y0: pin.y - 20, y1: pin.y + 20 }]

  /** Prints a label if there is a clear spot for all of it. Half on gold and half on blue would be unreadable. */
  const put = (cx: number, cy: number, half: number, text: string): EdgeLabel | null => {
    const box: Box = { x0: cx - half, x1: cx + half, y0: cy - 6, y1: cy + 6 }
    if (box.x0 < left + 4 || box.x1 > right - 4 || box.y0 < top + 1 || box.y1 > bottom - 4) return null
    if (lines.some((line) => through(grow(box, 4, 4), line)) || taken.some((other) => overlap(grow(box, 7, 6), other))) return null
    // Looked at every few pixels, because a band of another color can be thinner than the text is tall.
    const columns = Math.ceil(half / 2)
    const rule = under(cx, cy)?.decidedBy
    for (let py = box.y0 - 2; py <= box.y1 + 2; py += 2) {
      for (let i = 0; i <= columns; i++) if (under(box.x0 + (2 * half * i) / columns, py)?.decidedBy !== rule) return null
    }
    taken.push(box)
    const spot = under(cx, cy)
    return { x: cx, y: cy, half, text, tone: spot ? toneOf(spot) : 'nothing' }
  }

  /** The middle of the line of labels along the top edge. */
  const row = top + (narrow ? 8.5 : 12.5)
  const leaves = homePrice === null ? { top: null, right: null } : edgeCrossings(roof, homePrice)
  // The dashed line is named where it leaves the map, on the side away from the solid one.
  const away = homePrice !== null && homePrice < price ? -1 : 1
  const half = narrow ? 30 : 34
  const home = (leaves.right !== null && put(right - half - 6, y(leaves.right) - away * 12, half, 'This home'))
    || (leaves.top !== null && put(x(leaves.top) + away * (half + 7), row, half, 'This home')) || null

  const prices = levels.flatMap((level) => {
    const at = edgeCrossings(roof, level, level * 0.02)
    const text = usdShort(level)
    const reach = text.length * (narrow ? 3.9 : 4.2)
    const above = at.top === null ? null : put(x(at.top), row, reach, text)
    // A line that only cuts the corner needs its price once.
    const corner = above !== null && at.right !== null && Math.hypot(right - above.x, y(at.right) - above.y) < 140
    const beside = at.right === null || corner ? null : put(right - reach - 6, y(at.right), reach, text)
    return [above, beside].filter((label) => label !== null)
  })
  return {
    prices, home,
    /** The dashed line is on the map without its name: there was no room, or it ends where the price jumps. */
    unnamedHome: !home && dashed.length > 0,
  }
}
