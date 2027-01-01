import { averageBalanceFactor } from './math'
import {
  costPerLoanDollar, EDGE, fixedPerMonth, HAIR, loanAt, loanRateAt, LTV_GRACE, maxLtv, paymentCeiling, priceOut, solveMaxPrice, tierFor, type Position, type PricingTier, type SolveSpec,
} from './solver'

/**
 * Questions about one specific home. For a fixed price every rule is linear in the down payment
 * inside a pricing tier, so the workable range of down payments has a closed form per tier.
 */

export type Rule = 'frontRatio' | 'backRatio' | 'cash' | 'loanLimit' | 'loanFloor' | 'minDown'

export interface Check {
  rule: Rule
  ok: boolean
  actual: number
  limit: number
  /** How far over the limit, in dollars (per month for the ratios). Negative = room to spare. */
  over: number
  /** For a loan that is too big: from this share of the price down, this lender allows larger ones. */
  largerFrom?: number
}

/** More than adding up cash in floating point is ever off by, in dollars. */
const NOISE = 1e-6
/**
 * What every rule lets pass: half a cent, because they are judged in money and not in floating point. A total that is
 * over by exactly that much passes as well, on whichever side of it adding up came out.
 */
const CENT = 0.005 + 2 * NOISE
/** Whole dollars that cover an amount: the next one up, unless it is over by no more than the rules let pass. For whatever someone has to have. */
export const enough = (dollars: number) => Math.ceil(dollars - CENT + NOISE)
/** The lowest weekly average on record is 2.18% (15 years, August 2021). Needing less than this is no plan. */
const LOWEST_RATE = 0.02
/** A purchase that survives this much of a rise has next to no loan: the rate doesn't matter to it. */
export const ANY_RATE = 0.25

export function checkRules(spec: SolveSpec, pos: Position): Check[] {
  const checks: Check[] = []
  const add = (rule: Rule, actual: number, limit: number, over: number) =>
    checks.push({ rule, ok: over <= CENT, actual, limit, over })
  if (spec.frontEndLimit !== null)
    add('frontRatio', pos.frontRatio, spec.frontEndLimit, pos.monthly.total - spec.frontEndLimit * spec.monthlyIncome)
  if (spec.backEndLimit !== null)
    add('backRatio', pos.backRatio, spec.backEndLimit, pos.monthly.total + spec.monthlyDebts - spec.backEndLimit * spec.monthlyIncome)
  add('cash', pos.cash.total, spec.cash, pos.cash.total - spec.cash)
  if (spec.loanLimit !== null) add('loanLimit', pos.loan, spec.loanLimit, pos.loan - spec.loanLimit)
  if (spec.loanFloor) add('loanFloor', pos.loan, spec.loanFloor, spec.loanFloor - pos.loan)
  // Judged on the LTV a lender would compute, so a down payment rounded to whole dollars still passes.
  const minDown = pos.price * (1 - maxLtv(spec) - LTV_GRACE)
  add('minDown', pos.down, Math.max(0, minDown), minDown - pos.down)
  return checks
}

/** Whether this much down meets every rule, judged and priced the way it is for someone who types it. */
function passes(spec: SolveSpec, price: number, down: number): boolean {
  const at = priceOut(spec, price, down, LTV_GRACE)
  return at !== null && checkRules(spec, at).every((c) => c.ok)
}

interface Segment {
  /** Down payments covered by this tier: [from, to]. */
  from: number
  to: number
  /** Housing payment = pay0 - a * down */
  a: number
  pay0: number
  tier: PricingTier
  /** Closing costs for each dollar borrowed. */
  loanRate: number
}

function segments(spec: SolveSpec, price: number): Segment[] {
  const perPrice = (spec.taxRate + spec.insuranceRate) / 12
  const fixed = fixedPerMonth(spec)
  return spec.tiers.flatMap((t) => {
    const a = costPerLoanDollar(t, spec.termMonths)
    // From this loan on, a tax on all of it is higher.
    const line = spec.loanStep ? loanAt(spec.loanStep, t) : Infinity
    // The lower LTV edge belongs to the next tier down. The same hair's breadth as the solver, so the two always agree.
    const to = t.ltvLo === 0 ? price : price * (1 - t.ltvLo - EDGE)
    const whole = { from: price * (1 - t.ltvHi), to, a, pay0: a * price + perPrice * price + fixed, tier: t, loanRate: loanRateAt(spec, t, 0) }
    if (price < line) return [whole]
    const large = { ...whole, to: Math.min(to, price - line), loanRate: loanRateAt(spec, t, line) }
    const small = { ...whole, from: Math.max(whole.from, price - line + HAIR) }
    return [large, small].filter((s) => s.from <= s.to)
  })
}

const cashFor = (spec: SolveSpec, price: number, s: Segment, down: number) =>
  down + spec.closingFixed + spec.closingRate * price + s.loanRate * (price - down) + spec.reserveMonths * (s.pay0 - s.a * down)

interface Interval { lo: number; hi: number; seg: Segment }

/**
 * Every down payment that satisfies the chosen rules, one interval per pricing tier. The tiers are
 * kept apart on purpose: crossing an LTV breakpoint can move the payment either way (insurance
 * drops at 80%, but some lenders charge a higher rate there), so the workable set can have gaps.
 */
function workable(spec: SolveSpec, price: number, use: { payment?: boolean; loan?: boolean; cash?: boolean }): Interval[] {
  const ceiling = use.payment ? paymentCeiling(spec).amount : Infinity
  const out: Interval[] = []
  for (const seg of segments(spec, price)) {
    let lo = seg.from
    let hi = seg.to
    /** What half a cent is worth in dollars down. */
    let slack = CENT
    if (ceiling !== Infinity) lo = Math.max(lo, (seg.pay0 - ceiling) / seg.a)
    if (use.loan && spec.loanLimit !== null) lo = Math.max(lo, price - spec.loanLimit)
    if (use.loan && spec.loanFloor) hi = Math.min(hi, price - spec.loanFloor)
    if (use.cash) {
      // Cash needed = atZero + slope * down. With very long reserves the slope turns negative:
      // a bigger down payment then frees more reserves than it costs. Where it frees exactly as much,
      // the slope is zero and any noise in the sum would decide the answer.
      const slope = 1 - seg.loanRate - spec.reserveMonths * seg.a
      const spare = spec.cash - cashFor(spec, price, seg, 0) + NOISE
      if (slope > 0) hi = Math.min(hi, spare / slope)
      else if (slope < 0) lo = Math.max(lo, spare / slope)
      else if (spare < 0) continue
      slack = CENT / Math.min(1, Math.abs(slope) || 1)
    }
    // Where the cash just covers a loan with nothing down, that sum can end a hair below zero.
    if (lo <= hi + slack) out.push({ lo: Math.max(0, Math.min(lo, hi)), hi: Math.max(0, hi), seg })
  }
  return out
}

/** Just under 20% counts as 20% once someone types it. This is the largest amount that doesn't. */
const shortOfNext = (price: number, { ltvLo }: PricingTier) => (ltvLo === 0 ? price : Math.ceil(price * (1 - ltvLo - LTV_GRACE)) - 1)

/**
 * People read and type whole dollars, so a down payment we pick is one wherever that works as well, judged and priced the
 * way it is for someone who types it. At the highest price there can be room for less than a dollar, and only the exact
 * amount does. undefined = that doesn't either.
 */
function wholeDown(spec: SolveSpec, price: number, { lo, hi, seg: { tier } }: Interval, down: number): number | undefined {
  const near = [Math.round(down), Math.floor(down), Math.ceil(down)]
  // First what meets every rule to the letter, then what only passes because each is judged to half a cent, or by the LTV a
  // lender sees. Nobody borrows a few cents: then it is the whole price, which can have cents of its own.
  const nearby = price - down < 1 ? [price] : [...near.filter((value) => value >= lo && value <= hi), ...near, Math.min(shortOfNext(price, tier), near[1]), down]
  // With no room to stay clear of the next tier, it is a purchase in that one.
  return nearby.find((value) => isIn(spec, price, tier, value) && passes(spec, price, value)) ?? nearby.find((value) => passes(spec, price, value))
}

/** Whether a lender would price this much down in that tier. */
const isIn = (spec: SolveSpec, price: number, tier: PricingTier, down: number) => tierFor(spec, 1 - down / price, LTV_GRACE) === tier

/** Where this buyer's cash runs out, after closing costs and reserves. */
const mostCash = (spec: SolveSpec, price: number) =>
  workable(spec, price, { cash: true }).reduce<Interval | null>((a, b) => (a && a.hi >= b.hi ? a : b), null)

/** The largest down payment this buyer's cash can cover, after closing costs and reserves. null = none works. */
export const largestDown = (spec: SolveSpec, price: number): number | null => mostCash(spec, price)?.hi ?? null

/** The smallest down payment that keeps the payment and loan size inside the limits. null = none works. */
export function smallestDown(spec: SolveSpec, price: number): number | null {
  const all = workable(spec, price, { payment: true, loan: true })
  return all.length ? Math.min(...all.map((i) => i.lo)) : null
}

/**
 * A sensible down payment when the buyer hasn't chosen one: 20% if that works (no mortgage
 * insurance), otherwise the workable amount closest to it. If nothing satisfies every rule, the
 * most their cash allows, so the checks show how far off they are.
 *
 * Also says which tier prices it, for an amount that only works in the one we found it in. undefined = the one a lender
 * sees, which overlooks the last hundredth of a percent of LTV (LTV_GRACE), so that it costs the same for whoever types it.
 */
function suggest(spec: SolveSpec, price: number): { down: number; tier?: PricingTier } {
  const target = Math.max(0.2, 1 - maxLtv(spec)) * price
  const all = workable(spec, price, { payment: true, loan: true, cash: true }).map((range) => {
    const exact = Math.min(Math.max(target, range.lo), range.hi)
    const typed = wholeDown(spec, price, range, exact)
    const [down, tier] = typed === undefined ? [exact, range.seg.tier] : [typed, undefined]
    return { down, tier, at: priceOut(spec, price, down, LTV_GRACE, tier)!, own: isIn(spec, price, range.seg.tier, down) }
  })
  // A purchase in the next tier that isn't quite there takes less in reserves than the least cash we name. It is for when there is no other.
  const own = all.filter((o) => o.own)
  const options = (own.length ? own : all)
    // Where the next tier starts a little further on, its lower payment can free more in reserves than the extra dollars down.
    .filter(({ at }, _, all) => !all.some((o) => o.at.monthly.total < at.monthly.total && o.at.cash.total <= at.cash.total))
  if (options.length) return options.reduce((a, b) => (Math.abs(b.down - target) < Math.abs(a.down - target) ? b : a))
  // Nothing works to the letter. Where the payment ends just where the cash does, or the smallest loan, both can need the half cent that every rule lets pass. A whole dollar right there still does.
  const last = workable(spec, price, { loan: true, cash: true })
    .flatMap(({ hi, seg }) => [Math.ceil(hi), Math.floor(hi)].map((down) => ({ down, seg })))
    .find(({ down, seg }) => isIn(spec, price, seg.tier, down) && passes(spec, price, down))
  if (last) return { down: last.down }
  // Nothing works, so this only shows how far off it is: for the same amount typed in as well, so it stays short of the next tier.
  const most = mostCash(spec, price)
  if (!most) return { down: price * (1 - maxLtv(spec)) }
  const { lo, hi, seg: { tier } } = most
  // With so much cash that a jumbo loan would be too small to be one, the smallest that is. Then it shows only what is really in the way.
  if (spec.loanFloor && price - hi < spec.loanFloor) return { down: Math.floor(price - spec.loanFloor) }
  if (price - hi < 1) return { down: hi }
  return { down: Math.max(Math.floor(Math.min(hi, shortOfNext(price, tier))), lo) }
}

/** The down payment closest to `wanted` that satisfies every rule. null = none does. */
export function nearestDown(spec: SolveSpec, price: number, wanted: number): number | null {
  return workable(spec, price, { payment: true, loan: true, cash: true })
    .map(({ lo, hi }) => Math.min(Math.max(wanted, lo), hi))
    .reduce<number | null>((a, b) => (a !== null && Math.abs(a - wanted) <= Math.abs(b - wanted) ? a : b), null)
}

export interface Requirements {
  /** Lowest yearly income that works with today's cash and debts. null = no income is enough. */
  annualIncome: number | null
  /** Lowest cash that works with today's income and debts. null = no cash is enough. */
  cash: number | null
  /** Highest monthly debts that still work. null = even zero debt is not enough. */
  monthlyDebts: number | null
  /** How far today's rates could move (+ or -) before this price stops or starts working. null = no rate a buyer could hope for works. */
  rateShift: number | null
}

export const NO_WAY: Requirements = { annualIncome: null, cash: null, monthlyDebts: null, rateShift: null }

/** With two loans to choose from, each requirement is the easier of the two. */
export function easier(a: Requirements, b: Requirements): Requirements {
  const pick = (choose: (...n: number[]) => number, x: number | null, y: number | null) => (x === null ? y : y === null ? x : choose(x, y))
  return {
    annualIncome: pick(Math.min, a.annualIncome, b.annualIncome), cash: pick(Math.min, a.cash, b.cash),
    monthlyDebts: pick(Math.max, a.monthlyDebts, b.monthlyDebts), rateShift: pick(Math.max, a.rateShift, b.rateShift),
  }
}

const topRate = (spec: SolveSpec) => Math.max(...spec.tiers.map((t) => t.annualRate), 0)

/**
 * For each input on its own: what would it have to be for this price to work? `today` is the rate people know, the
 * market's or the one they typed: each loan sits a little above or below it, but news about rates is about that one.
 */
export function whatItTakes(spec: SolveSpec, price: number, today = topRate(spec)): Requirements {
  // Beside each amount stands a down payment in whole dollars. Where none passes with the least that would do, it has to cover the next one.
  const isWhole = (change: Partial<SolveSpec>, range: Interval, down: number) => Number.isInteger(wholeDown({ ...spec, ...change }, price, range, down))
  // The lowest payment today's cash can buy down to. Within a tier, more down always means less per month.
  const ranges = workable(spec, price, { loan: true, cash: true })
  const monthly = ({ seg }: Interval, down: number) => seg.pay0 - seg.a * down
  let annualIncome: number | null = null
  let monthlyDebts: number | null = null
  if (ranges.length) {
    const earns = (payment: number) => 12 * Math.max(
      spec.frontEndLimit === null ? 0 : payment / spec.frontEndLimit, spec.backEndLimit === null ? 0 : (payment + spec.monthlyDebts) / spec.backEndLimit,
    )
    annualIncome = Math.min(...ranges.map((range) => {
      const least = earns(monthly(range, range.hi))
      return isWhole({ monthlyIncome: Math.ceil(least) / 12 }, range, range.hi) ? least : earns(monthly(range, Math.max(Math.floor(range.hi), range.lo)))
    }))
    const lowest = Math.min(...ranges.map((range) => monthly(range, range.hi)))
    const frontOk = spec.frontEndLimit === null || lowest <= spec.frontEndLimit * spec.monthlyIncome + CENT
    const room = spec.backEndLimit === null ? Infinity : spec.backEndLimit * spec.monthlyIncome - lowest
    if (frontOk && room >= -CENT) monthlyDebts = Math.max(0, room)
  }

  // The least cash among down payments that keep the payment inside the limits. Cash need is linear
  // in the down payment, so the cheapest point of each interval is one of its ends.
  const needs = workable(spec, price, { payment: true, loan: true }).flatMap((range) => {
    const [least, atMost] = [range.lo, range.hi].map((down) => cashFor(spec, price, range.seg, down))
    return [isWhole({ cash: enough(least) }, range, range.lo) ? least : cashFor(spec, price, range.seg, Math.min(Math.ceil(range.lo), range.hi)), atMost]
  })
  const cash = needs.length ? Math.max(0, Math.min(...needs)) : null

  return { annualIncome, cash, monthlyDebts, rateShift: highestShift((shift) => solveMaxPrice(shiftRates(spec, shift)).price >= price, today) }
}

/** The same question when the buyer has already settled on a down payment. */
export function whatItTakesAt(spec: SolveSpec, price: number, down: number, today = topRate(spec)): Requirements {
  const pos = priceOut(spec, price, down, LTV_GRACE)
  if (!pos) return NO_WAY
  const failed = new Set(checkRules(spec, pos).filter((c) => !c.ok).map((c) => c.rule))
  // No amount of money fixes a loan of the wrong size.
  if (failed.has('loanLimit') || failed.has('loanFloor') || failed.has('minDown')) return NO_WAY

  const { total } = pos.monthly
  const front = spec.frontEndLimit === null ? 0 : total / spec.frontEndLimit
  const back = spec.backEndLimit === null ? 0 : (total + spec.monthlyDebts) / spec.backEndLimit
  const paymentOk = !failed.has('frontRatio') && !failed.has('backRatio')
  const debtRoom = spec.backEndLimit === null ? Infinity : spec.backEndLimit * spec.monthlyIncome - total
  return {
    annualIncome: failed.has('cash') ? null : Math.max(front, back) * 12,
    cash: paymentOk ? pos.cash.total : null,
    monthlyDebts: failed.has('cash') || failed.has('frontRatio') || debtRoom < -CENT ? null : Math.max(0, debtRoom),
    rateShift: highestShift((shift) => passes(shiftRates(spec, shift), price, down), today),
  }
}

export function shiftRates(spec: SolveSpec, shift: number): SolveSpec {
  return {
    ...spec, tiers: spec.tiers.map((t) => {
      const annualRate = Math.max(0, t.annualRate + shift)
      // FHA and USDA charge for insurance on the year's average balance, which falls more slowly at a higher rate.
      return { ...t, annualRate, miRate: t.mi?.basis === 'averageBalance' ? t.mi.annualRate * averageBalanceFactor(annualRate, spec.termMonths) : t.miRate }
    }),
  }
}

/** The largest rate change that still works, by bisection. null if nothing does, down to the lowest rates on record. */
function highestShift(works: (shift: number) => boolean, today: number): number | null {
  let lo = Math.min(0, LOWEST_RATE - today)
  let hi = ANY_RATE
  if (!works(lo)) return null
  if (works(hi)) return hi
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (works(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** With no down payment given, our own suggestion. */
export function assessHome(spec: SolveSpec, price: number, down?: number) {
  const { down: chosen, tier } = down === undefined ? suggest(spec, price) : { down, tier: undefined }
  const position = priceOut(spec, price, chosen, LTV_GRACE, tier)
  if (!position) return { affordable: false, position: null, checks: [] as Check[], down: chosen }
  const checks = checkRules(spec, position)
  return { affordable: checks.every((c) => c.ok), position, checks, down: chosen }
}
