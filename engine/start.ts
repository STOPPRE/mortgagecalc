/**
 * Investing early and stopping, against starting later and keeping on. Pure functions.
 *
 * The arithmetic is the growth calculator's: a yearly return applied monthly, and money added at the end of each month.
 * Time starts on the birthday the early saver begins. With inflation, every figure is in dollars of that day.
 */
import { compare, GROWTH_LIMITS, project, summarize, type GrowthPoint } from './growth'

/** What a calculation accepts. The page and every tool use the same limits. */
export const START_LIMITS = { age: { min: 0, max: 100 }, rate: GROWTH_LIMITS.rate, inflation: GROWTH_LIMITS.inflation, money: GROWTH_LIMITS.money } as const

export interface StartInput {
  /** The early saver begins at `from` and puts in nothing more from `stop` on. */
  early: { from: number; stop: number; monthly: number }
  /** The late one begins at `from` and keeps on until `end`. */
  late: { from: number; monthly: number }
  /** The age at which both are compared. */
  end: number
  ratePct: number
  inflationPct: number
}

/** The one in the accent is the early saver. */
export type StartModel = ReturnType<typeof compareStart>

export function compareStart(input: StartInput) {
  const { early, late, end, ratePct, inflationPct } = input
  const years = end - early.from
  const save = (from: number, to: number, monthly: number) => {
    const points = project({ start: 0, monthly, ratePct, years, inflationPct, during: [from - early.from, to - early.from] })
    return { from, to, monthly, points, summary: summarize(points) }
  }
  const [first, second] = [save(early.from, early.stop, early.monthly), save(late.from, end, late.monthly)]
  const [e, l] = [first.summary.finalBalance, second.summary.finalBalance]
  const { leader, gap } = compare(e, l)
  // What someone ends with grows in step with what they put in, so one dollar a month tells the rest.
  const perDollar = save(late.from, end, 1).summary.finalBalance
  return {
    input, years, real: inflationPct > 0,
    early: first, late: second,
    leader: leader === null ? null : (['early', 'late'] as const)[leader], gap,
    hasMoney: first.summary.contributed + second.summary.contributed > 0,
    maxBalance: Math.max(...[first, second].flatMap(({ points, summary }) => [summary.contributed, ...points.map((p) => p.balance)])),
    /** What the late saver would have to put in every month to end level. */
    toMatch: e / perDollar,
    /** The age at which the late saver passes the early one, or null. */
    passedAt: passes(first.points, second.points, early.from),
    /** What the early saver ends with by never stopping, and by starting a few years later each time. */
    waits: [0, 5, 10, 15, 20].map((wait) => early.from + wait).filter((from) => from < end).map((from) => ({ from, ...save(from, end, early.monthly).summary })),
  }
}

/** Null too when the early saver was never ahead. */
function passes(early: GrowthPoint[], late: GrowthPoint[], from: number): number | null {
  const ahead = early.findIndex((p, i) => p.balance > late[i].balance + 0.005)
  if (ahead < 0) return null
  const month = early.findIndex((p, i) => i > ahead && late[i].balance > p.balance + 0.005)
  return month < 0 ? null : from + Math.floor(month / 12)
}

export interface StartRow { period: number; month: number; early: GrowthPoint; late: GrowthPoint }

/** Rows for the schedule table. */
export function startRows({ early, late }: StartModel, step: 'year' | 'month'): StartRow[] {
  const stride = step === 'year' ? 12 : 1
  return early.points.filter((p) => p.month > 0 && p.month % stride === 0)
    .map((p) => ({ period: p.month / stride, month: p.month, early: p, late: late.points[p.month] }))
}

/** Plain sentences describing the outcome, for the finding and for screen readers. */
export function describeStart(model: StartModel, format: (dollars: number) => string): string {
  const { early, late, input: { end }, leader, gap, passedAt, hasMoney, real } = model
  if (!hasMoney) return 'Enter a monthly amount to see the comparison.'
  const tell = (name: string, { from, to, summary }: typeof early) =>
    `${name} puts in ${format(summary.contributed)} from age ${from} to ${to} and has ${format(summary.finalBalance)} at ${end}.`
  const outcome = leader === null ? 'They end level.'
    : leader === 'early' ? `Early finishes ${format(gap)} ahead.`
      : `Late finishes ${format(gap)} ahead${passedAt === null ? '' : `, after passing Early at age ${passedAt}`}.`
  return `${tell('Early', early)} ${tell('Late', late)} ${outcome}${real ? ` Every figure is in the dollars of age ${early.from}.` : ''}`
}
