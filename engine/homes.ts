/**
 * How home values are spread within a county, from the Census Bureau's 26 value brackets.
 * Values are owners' own estimates of what their home would sell for, not listings.
 */

/** Lower edge of each bracket, in dollars. The last one is open-ended. */
export const VALUE_EDGES = [
  0, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000, 50_000, 60_000, 70_000, 80_000, 90_000, 100_000,
  125_000, 150_000, 175_000, 200_000, 250_000, 300_000, 400_000, 500_000, 750_000, 1_000_000, 1_500_000, 2_000_000,
]
/** Where the open top bracket is treated as ending. Nothing above $2M can be told apart in this data. */
const TOP = 4_000_000

const upper = (i: number) => VALUE_EDGES[i + 1] ?? TOP

/** Share of homes worth `price` or less. `index` moves the survey's values to today's level. */
export function shareWithin(counts: number[], price: number, index = 1): number {
  const total = counts.reduce((a, b) => a + b, 0)
  if (!total) return 0
  const p = price / index
  let sum = 0
  for (let i = 0; i < counts.length; i++) {
    const lo = VALUE_EDGES[i]
    if (p <= lo) break
    sum += counts[i] * Math.min(1, (p - lo) / (upper(i) - lo))
  }
  return sum / total
}

/** The value that a given share of homes sit at or under. */
export function valueAtShare(counts: number[], share: number, index = 1): number {
  const total = counts.reduce((a, b) => a + b, 0)
  let left = Math.min(1, Math.max(0, share)) * total
  for (let i = 0; i < counts.length; i++) {
    if (left <= counts[i] && counts[i] > 0) return index * (VALUE_EDGES[i] + (upper(i) - VALUE_EDGES[i]) * (left / counts[i]))
    left -= counts[i]
  }
  return index * TOP
}
