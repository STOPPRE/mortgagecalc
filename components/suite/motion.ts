/**
 * VeraGood Atelier motion contract, for JavaScript-driven tweens.
 * The values mirror the --vg-motion-* tokens in app/styles/atelier-tokens.css.
 * Every sequence is finite and settles; nothing loops.
 */
export const DURATION = Object.freeze({
  press: 120,
  transition: 240,
  icon: 600,
  reveal: 900,
  lightStudy: 1500,
})

/** cubic-bezier(0.22, 1, 0.36, 1), the Atelier signature ease, in closed form (ease-out quint). */
export const ease = (t: number) => 1 - Math.pow(1 - t, 5)

export const lerpNumber = (from: number, to: number, t: number) => from + (to - from) * t

/** Element-wise tween for the chart: numbers and equal-length number arrays. */
export function lerpChart<T extends Record<string, number | number[]>>(from: Partial<T>, to: T, t: number): T {
  const out: Record<string, number | number[]> = {}
  for (const key of Object.keys(to)) {
    const a = from[key]
    const b = to[key]
    if (Array.isArray(b)) {
      out[key] = b.map((value, i) => lerpNumber(Array.isArray(a) && a[i] != null ? a[i] : value, value, t))
    } else {
      out[key] = lerpNumber(typeof a === 'number' ? a : b, b, t)
    }
  }
  return out as T
}
