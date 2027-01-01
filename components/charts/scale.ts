/** Small helpers every chart shares. */

export type Scale = (value: number) => number

export const linear = (d0: number, d1: number, r0: number, r1: number): Scale => (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0)

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

const STEPS = [1, 1.5, 2, 3, 4, 5, 6, 8, 10]

/** The smallest round number at or above `n`: 1, 1.5, 2, 3 … times a power of ten. */
export function roundUp(n: number): number {
  const power = 10 ** Math.floor(Math.log10(n))
  return STEPS.find((s) => s * power >= n * (1 - 1e-9))! * power
}

/** Round tick values from 0 to `max`, about `count` of them. */
export function ticks(max: number, count: number): number[] {
  const rough = max / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((s) => s * power).find((s) => s >= rough * (1 - 1e-9))!
  const out: number[] = []
  for (let v = step; v <= max * (1 + 1e-9); v += step) out.push(v)
  return out
}

/** Round values strictly between `lo` and `hi`, about `count` of them, for an axis that doesn't start at 0. */
export function ticksIn(lo: number, hi: number, count: number): number[] {
  const step = ticks(hi - lo, count)[0]
  return ticks(hi, hi / step).filter((v) => v > lo && v < hi)
}

/**
 * How far an axis runs. It keeps still while the value stays in the middle of it, so the picture
 * doesn't jump with every keystroke.
 */
export function axisMax(value: number, room: number, floor: number, previous?: number): number {
  const fits = previous !== undefined && previous >= floor && value <= previous * 0.88 && value >= previous * 0.2
  return fits ? previous : Math.max(floor, roundUp(Math.max(value, 1) * room))
}

interface Box { x0: number; x1: number; y0: number; y1: number }

/**
 * Where a label fits against a level line without touching a curve: above the line where the curve runs
 * below it, or under it where the curve runs above. The first clear stretch from the left wins, and above
 * is tried first. `taken` holds other labels to stay clear of. Null when the curve leaves no room.
 */
export function besideLine(curve: [x: number, y: number][], line: number, size: { width: number; height: number }, taken: Box[] = []): { x: number; above: boolean } | null {
  const pad = 6
  for (const above of [true, false]) {
    const [y0, y1] = above ? [line - size.height - pad, line - pad] : [line + pad, line + size.height + pad]
    let from = curve[0][0]
    for (const [x, y] of curve) {
      // How far past the line the curve may stray and still not reach the text.
      if (above ? y < line - pad / 2 : y > line + pad / 2) { from = x + pad; continue }
      const hit = taken.find((b) => b.x1 > from && b.x0 < from + size.width && b.y1 > y0 && b.y0 < y1)
      if (hit) { from = Math.max(from, hit.x1 + pad); continue }
      if (x >= from + size.width + pad) return { x: from, above }
    }
  }
  return null
}

export const xy = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`

export const polyline = (points: [number, number][]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${xy(x, y)}`).join('')
