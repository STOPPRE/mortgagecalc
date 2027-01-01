/**
 * Growth of savings under two sets of assumptions. Pure functions.
 *
 * Conventions:
 * - The annual return is a nominal rate compounded monthly (rate / 12 each month).
 * - Contributions land at the end of each month.
 * - Inflation is an effective annual rate. When it is above zero every figure is
 *   deflated to today's dollars: a value at month m is divided by (1 + i)^(m / 12).
 *   Contributions are deflated at the month they are made.
 */

/** What a calculation accepts. The page and every tool use the same limits. */
export const GROWTH_LIMITS = {
  years: { min: 1, max: 60 },
  rate: { min: -50, max: 50 },
  inflation: { min: 0, max: 25 },
  money: { max: 1_000_000_000 },
} as const

export interface Plan {
  start: number
  monthly: number
  ratePct: number
}

export interface GrowthPoint {
  month: number
  balance: number
  contributed: number
}

export interface GrowthInput {
  years: number
  inflationPct: number
  scenarios: [Plan & { name: string }, Plan & { name: string }]
}

/** One point per month, month 0 first. `during` limits the contributions to some of the years, such as 0 to 10. */
export function project({ start, monthly, ratePct, years, inflationPct = 0, during = [0, years] }: Plan & { years: number; inflationPct?: number; during?: [from: number, to: number] }): GrowthPoint[] {
  const months = Math.round(years * 12)
  const monthlyRate = ratePct / 100 / 12
  const inflation = inflationPct / 100
  const deflator = (month: number) => (inflation === 0 ? 1 : Math.pow(1 + inflation, month / 12))

  let balance = start
  let contributed = start
  const points: GrowthPoint[] = [{ month: 0, balance: start, contributed: start }]

  for (let month = 1; month <= months; month += 1) {
    const paid = month > during[0] * 12 && month <= during[1] * 12 ? monthly : 0
    balance = balance * (1 + monthlyRate) + paid
    const d = deflator(month)
    contributed += paid / d
    points.push({ month, balance: balance / d, contributed })
  }
  return points
}

export function summarize(points: GrowthPoint[]) {
  const last = points[points.length - 1]
  const growth = last.balance - last.contributed
  return {
    months: last.month,
    finalBalance: last.balance,
    contributed: last.contributed,
    growth,
    /** Growth as a share of what was put in; null when nothing was put in. */
    roi: last.contributed > 0 ? growth / last.contributed : null,
    /** Final balance as a multiple of what was put in; null when nothing was put in. */
    multiple: last.contributed > 0 ? last.balance / last.contributed : null,
  }
}

/** Which scenario ends with more, and by how much. `leader` is null on a tie (within half a cent). */
export function compare(finalA: number, finalB: number): { leader: 0 | 1 | null; gap: number } {
  const gap = Math.abs(finalA - finalB)
  if (gap < 0.005) return { leader: null, gap: 0 }
  return { leader: finalA > finalB ? 0 : 1, gap }
}

/** Rows for the schedule table. */
export function scheduleRows(pointsA: GrowthPoint[], pointsB: GrowthPoint[], step: 'year' | 'month') {
  const stride = step === 'year' ? 12 : 1
  const rows = []
  for (let month: number = stride; month < pointsA.length; month += stride) {
    const a = pointsA[month]
    const b = pointsB[month]
    rows.push({
      period: month / stride,
      month,
      balanceA: a.balance,
      balanceB: b.balance,
      contributedA: a.contributed,
      contributedB: b.contributed,
      /** Positive when the second scenario is ahead. */
      difference: b.balance - a.balance,
    })
  }
  return rows
}

/**
 * Resample a monthly series to a fixed number of evenly spaced values so two
 * series of any length can be tweened into each other.
 */
export function resample<K extends string>(points: Record<K, number>[], key: K, samples: number): number[] {
  const out = new Array<number>(samples)
  const lastIndex = points.length - 1
  for (let i = 0; i < samples; i += 1) {
    const position = (i / (samples - 1)) * lastIndex
    const lower = Math.floor(position)
    const upper = Math.min(lastIndex, lower + 1)
    const t = position - lower
    out[i] = points[lower][key] * (1 - t) + points[upper][key] * t
  }
  return out
}

export type GrowthModel = ReturnType<typeof compareGrowth>

/** Everything the page shows, from checked numbers. */
export function compareGrowth(values: GrowthInput) {
  const scenarios = values.scenarios.map((scenario, index) => {
    const points = project({ ...scenario, years: values.years, inflationPct: values.inflationPct })
    return { ...scenario, index, points, summary: summarize(points) }
  })
  const [a, b] = scenarios
  const { leader, gap } = compare(a.summary.finalBalance, b.summary.finalBalance)
  return {
    years: values.years,
    inflationPct: values.inflationPct,
    real: values.inflationPct > 0,
    scenarios,
    leader,
    gap,
    /** False when neither scenario has any money in it, so there is nothing to chart. */
    hasMoney: scenarios.some((s) => s.summary.contributed > 0),
    maxBalance: Math.max(...scenarios.map((s) => Math.max(s.summary.finalBalance, s.summary.contributed))),
  }
}

/** One plain sentence describing the outcome, for the finding and for screen readers. */
export function describeOutcome(model: GrowthModel, format: (dollars: number) => string): string {
  const [a, b] = model.scenarios
  const span = `${model.years} year${model.years === 1 ? '' : 's'}`
  const dollars = model.real ? ', in today’s dollars' : ''
  if (!model.hasMoney) return 'Enter a starting amount or a monthly contribution to see the forecast.'
  const ends = `After ${span}, ${a.name} reaches ${format(a.summary.finalBalance)} and ${b.name} reaches ${format(b.summary.finalBalance)}${dollars}.`
  if (model.leader === null) return `${ends} The two paths end level.`
  const lead = model.scenarios[model.leader]
  return `${ends} ${lead.name} finishes ${format(model.gap)} ahead.`
}
