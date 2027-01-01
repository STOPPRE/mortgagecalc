/** Axis helpers. Pure functions. */

/** A zero-based axis that ends on a clean number at or above `max`. */
export function niceScale(max: number, targetTicks = 4): { max: number; step: number; ticks: number[] } {
  if (!(max > 0)) return { max: 1, step: 1, ticks: [0, 1] }
  const rough = max / targetTicks
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)))
  const residual = rough / magnitude
  const factor = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10
  const step = factor * magnitude
  const top = Math.ceil(max / step - 1e-9) * step
  const ticks: number[] = []
  for (let value = 0; value <= top + step / 2; value += step) ticks.push(Number(value.toPrecision(12)))
  return { max: top, step, ticks }
}

/** Year ticks that fit: every 1, 2, 5, 10 or 20 years depending on room. */
export function yearTicks(years: number, maxLabels: number): number[] {
  const stride = [1, 2, 5, 10, 20].find((s) => years / s <= maxLabels) ?? 20
  const ticks: number[] = []
  for (let year = 0; year <= years; year += stride) ticks.push(year)
  if (ticks[ticks.length - 1] !== years) {
    // Keep the final year, dropping its neighbour if they would crowd.
    if (years - ticks[ticks.length - 1] < stride * 0.6) ticks.pop()
    ticks.push(years)
  }
  return ticks
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
