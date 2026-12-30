import type { MiTerms } from './amortization'
import { paymentFactor } from './math'
import type { LoanStep } from './place'

/**
 * The exact affordability solver.
 *
 * Unknowns: price P and down payment D. Write x = loan / price (the LTV). For a fixed x every
 * lending rule becomes a ceiling on P:
 *
 *   income     P <= (M - g) / (a*x + b)
 *   cash       P <= (A - c0 - N*g) / ((1 - x) + c1 + c2*x + N*(a*x + b))
 *   loan size  P <= Lmax / x
 *
 *   M  housing payment the debt ratios allow      a  monthly cost per $1 of loan (P&I + MI)
 *   g  monthly costs that don't depend on price   b  monthly cost per $1 of price (tax + insurance)
 *   A  cash    N  months of reserves              c0 + c1*P + c2*L  closing costs
 *
 * `a` and `c2` are constant inside a pricing tier (mortgage insurance, rate and fees change only at LTV
 * breakpoints), so within a tier each ceiling is a monotone function of x. The highest price is
 * therefore at a tier edge or where two ceilings cross, and those crossings have closed forms.
 * Checking that handful of points gives the true optimum: no search loop, no upper cap.
 *
 * Where c2 is higher for larger loans (New York City's mortgage tax), each side of that line is solved on its own.
 */

/** One LTV band (ltvLo, ltvHi] with constant pricing. All fractions. */
export interface PricingTier {
  ltvLo: number
  ltvHi: number
  /** Annual note rate. */
  annualRate: number
  /** Annual mortgage insurance as a share of the base loan, for the first year. */
  miRate: number
  /** Up-front fee rolled into the balance, as a share of the base loan. */
  financedFeeRate: number
  /** How this tier's mortgage insurance behaves after the first year. */
  mi?: MiTerms
}

export interface SolveSpec {
  monthlyIncome: number
  monthlyDebts: number
  /** Cash that may be spent or held as reserves. */
  cash: number
  /** Housing payment / income. null = this program has no front-end limit. */
  frontEndLimit: number | null
  /** (Housing payment + debts) / income. null = no back-end limit. */
  backEndLimit: number | null
  reserveMonths: number
  /** Annual property tax = taxBase + taxRate * price. The base is negative where an exemption comes off the top. */
  taxRate: number
  taxBase?: number
  /** Annual homeowners insurance = insuranceBase + insuranceRate * price. */
  insuranceBase: number
  insuranceRate: number
  hoaMonthly: number
  /**
   * Closing costs = closingFixed + closingRate * price + closingLoanRate * loan + mortgageTaxRate * balance. By the loan go discount
   * points and the lender's title insurance, by the balance taxes on the mortgage: on all it secures, a fee added to the loan included.
   */
  closingFixed: number
  closingRate: number
  closingLoanRate?: number
  mortgageTaxRate?: number
  loanStep?: LoanStep
  termMonths: number
  /** Largest base loan allowed. null = no limit. */
  loanLimit: number | null
  /** The base loan must be larger than this (jumbo loans start above the conforming limit). */
  loanFloor?: number
  /** These costs only hold up to this price, because a tax on the whole price starts just past it. */
  priceCap?: number
  /** Contiguous bands from 0 up to the program's maximum LTV. */
  tiers: PricingTier[]
}

/** `step`: a tax on the whole price starts here. `loanStep`: a higher tax on the whole mortgage does. */
export type Constraint = 'income' | 'cash' | 'loanLimit' | 'minDown' | 'step' | 'loanStep'

export interface Solution {
  price: number
  /** Base loan, before any financed fee. */
  loan: number
  down: number
  ltv: number
  tier: PricingTier | null
  /** Every rule that is exactly used up at this price. */
  binding: Constraint[]
  /** True when the best price sits just inside a cheaper pricing tier (for example at 80% LTV, to avoid PMI). */
  atTierEdge: boolean
}

/** Numbers this close are the same number: far below a cent on any realistic price. */
const EPS = 1e-9
/** How far above a tier's open lower edge we probe. 0.0001 points of LTV. */
export const EDGE = 1e-6
/** Below a dollar there is no purchase, only floating-point noise. */
const MIN_PRICE = 1
/** Just under a line where costs jump: a cent. */
export const HAIR = 0.01

export const NO_SOLUTION: Solution = {
  price: 0, loan: 0, down: 0, ltv: 0, tier: null, binding: [], atTierEdge: false,
}

export function maxLtv(spec: SolveSpec): number {
  return spec.tiers.length ? spec.tiers[spec.tiers.length - 1].ltvHi : 0
}

/** The largest housing payment the debt ratios allow, and which ratio sets it. */
export function paymentCeiling(spec: SolveSpec): { amount: number; ratio: 'front' | 'back' | null } {
  const front = spec.frontEndLimit === null ? Infinity : spec.frontEndLimit * spec.monthlyIncome
  const back = spec.backEndLimit === null ? Infinity : spec.backEndLimit * spec.monthlyIncome - spec.monthlyDebts
  if (front === Infinity && back === Infinity) return { amount: Infinity, ratio: null }
  return front < back ? { amount: front, ratio: 'front' } : { amount: back, ratio: 'back' }
}

/** Monthly housing costs that don't depend on the price. */
export function fixedPerMonth(spec: SolveSpec): number {
  return spec.hoaMonthly + (spec.insuranceBase + (spec.taxBase ?? 0)) / 12
}

interface Coefficients {
  /** M - g: payment room after costs that don't depend on price. */
  room: number
  /** A - c0 - N*g: cash after costs that don't depend on price. */
  funds: number
  /** b */
  perPrice: number
  closingRate: number
  reserves: number
  floor: number
}

function coefficients(spec: SolveSpec): Coefficients {
  const fixedMonthly = fixedPerMonth(spec)
  return {
    room: paymentCeiling(spec).amount - fixedMonthly,
    funds: spec.cash - spec.closingFixed - spec.reserveMonths * fixedMonthly,
    perPrice: (spec.taxRate + spec.insuranceRate) / 12,
    closingRate: spec.closingRate,
    reserves: spec.reserveMonths,
    floor: spec.loanFloor ?? 0,
  }
}

/** a: monthly cost of each $1 of base loan in this tier. */
export function costPerLoanDollar(tier: PricingTier, termMonths: number): number {
  return paymentFactor(tier.annualRate, termMonths) * (1 + tier.financedFeeRate) + tier.miRate / 12
}

/** The loan that takes a mortgage over this line, before a fee is added to it. */
export const loanAt = (step: LoanStep, tier: PricingTier): number => step.from / (1 + tier.financedFeeRate)

/** Closing costs for each dollar of a loan of this size. */
export const loanRateAt = ({ closingLoanRate = 0, mortgageTaxRate = 0, loanStep }: SolveSpec, tier: PricingTier, loan: number): number =>
  closingLoanRate + (mortgageTaxRate + (loanStep && loan >= loanAt(loanStep, tier) ? loanStep.rate : 0)) * (1 + tier.financedFeeRate)

/** What a tier brings to the rules, under or over the line where a tax on the whole mortgage rises. */
export interface Terms {
  a: number
  /** c2 */
  loanRate: number
  limit: number
  limitedBy: 'loanLimit' | 'loanStep'
}

function termsOf(spec: SolveSpec, tier: PricingTier, over: boolean): Terms {
  const most = spec.loanLimit ?? Infinity
  const line = spec.loanStep ? loanAt(spec.loanStep, tier) : Infinity
  // The lender would lend more. It is the tax that stops here.
  const held = !over && line - HAIR < most
  return {
    a: costPerLoanDollar(tier, spec.termMonths), loanRate: loanRateAt(spec, tier, over ? line : 0),
    limit: held ? line - HAIR : most, limitedBy: held ? 'loanStep' : 'loanLimit',
  }
}

function ceilings(c: Coefficients, { a, loanRate, limit }: Terms, x: number) {
  const perPrice = a * x + c.perPrice
  const cashPerPrice = 1 - x + c.closingRate + loanRate * x + c.reserves * perPrice
  return {
    income: c.room === Infinity || perPrice === 0 ? Infinity : c.room / perPrice,
    // With 0% down, no closing costs and no reserves, buying takes no cash at all.
    cash: cashPerPrice === 0 ? Infinity : c.funds / cashPerPrice,
    loanLimit: x === 0 ? Infinity : limit / x,
  }
}

function finish(spec: SolveSpec, tier: PricingTier, x: number, price: number, c: Coefficients, terms: Terms): Solution {
  const caps = ceilings(c, terms, x)
  const near = (cap: number) => cap !== Infinity && Math.abs(cap - price) <= EPS * Math.max(1, price)
  const binding: Constraint[] = []
  if (near(caps.income)) binding.push('income')
  if (near(caps.cash)) binding.push('cash')
  if (near(caps.loanLimit)) binding.push(terms.limitedBy)
  if (price === spec.priceCap) binding.push('step')
  const top = maxLtv(spec)
  const atCap = Math.abs(x - top) <= EPS
  if (atCap) binding.push('minDown')
  return {
    price,
    loan: x * price,
    down: (1 - x) * price,
    ltv: x,
    tier,
    binding,
    atTierEdge: !atCap && spec.tiers.some((t) => Math.abs(t.ltvHi - x) <= EPS),
  }
}

/**
 * Solves both sides of the line where a tax on the whole mortgage rises. The upper side charges every loan the higher rate.
 * For one under the line that is too much, but then the lower side reaches at least as far, so the better of the two is right.
 */
const bothSides = (solve: (spec: SolveSpec, over: boolean, ...rest: number[]) => Solution) => (spec: SolveSpec, ...rest: number[]): Solution => {
  const under = solve(spec, false, ...rest)
  if (!spec.loanStep) return under
  const over = solve(spec, true, ...rest)
  return over.price > under.price ? over : under
}

/** What every tier brings to the rules, under and over the line. The same for buyers who differ only in what they earn, owe and have. */
export type KnownTerms = [under?: Terms[], over?: Terms[]]

/** The highest price this buyer can pay, choosing the best down payment. Someone who asks for many buyers can pass `known` along. */
export function solveMaxPrice(spec: SolveSpec, known: KnownTerms = []): Solution {
  const under = maxPriceOf(spec, false, 0, known)
  return (spec.loanStep && maxPriceOf(spec, true, under?.price ?? 0, known)) || under || NO_SOLUTION
}

/** null = nothing above `least`. */
function maxPriceOf(spec: SolveSpec, over: boolean, least: number, known: KnownTerms): Solution | null {
  const c = coefficients(spec)
  if (!(c.room >= 0) || !(c.funds >= 0)) return null

  let best: { price: number; x: number; tier: PricingTier; terms: Terms } | null = null
  let toBeat = least
  const all = known[over ? 1 : 0] ??= spec.tiers.map((tier) => termsOf(spec, tier, over))
  for (let i = 0; i < all.length; i++) {
    const [tier, terms] = [spec.tiers[i], all[i]]
    const { a, limit } = terms
    // The smallest allowed loan already costs more than the whole budget.
    if (c.floor * a > c.room) continue
    const lo = tier.ltvLo === 0 ? 0 : tier.ltvLo + EDGE
    const base = 1 + c.closingRate + c.reserves * c.perPrice
    const slope = 1 - terms.loanRate - c.reserves * a
    // The payment and the loan limit allow the most with the smallest share borrowed, and savings with the largest.
    // Not even all of that together would beat the best price so far. This runs for every point of a map.
    const [small, large] = [ceilings(c, terms, lo), ceilings(c, terms, tier.ltvHi)]
    if (!(Math.min(small.income, small.loanLimit, Math.max(small.cash, large.cash)) > toBeat)) continue

    const candidates = [tier.ltvHi, lo]
    if (c.room !== Infinity) {
      // income ceiling = cash ceiling
      candidates.push((c.room * base - c.funds * c.perPrice) / (c.funds * a + c.room * slope))
    }
    if (limit !== Infinity) {
      // loan limit = cash ceiling
      candidates.push((limit * base) / (c.funds + limit * slope))
    }
    if (c.floor > 0) {
      // where the smallest allowed loan first becomes possible, by income and by cash
      if (c.room !== Infinity) candidates.push((c.floor * c.perPrice) / (c.room - c.floor * a))
      candidates.push((c.floor * base) / (c.funds + c.floor * slope))
    }

    for (const x of candidates) {
      if (!(x >= lo && x <= tier.ltvHi)) continue
      const caps = ceilings(c, terms, x)
      const price = Math.min(caps.income, caps.cash, caps.loanLimit)
      if (!(price >= MIN_PRICE) || !(price > toBeat)) continue
      if (c.floor > 0 && x * price < c.floor * (1 - EPS)) continue
      best = { price, x, tier, terms }
      toBeat = price * (1 + EPS)
    }
  }
  if (!best) return null
  const cap = spec.priceCap
  if (cap === undefined || best.price <= cap) return finish(spec, best.tier, best.x, best.price, c, best.terms)
  // At a lower price the same share down still passes every rule. Only a minimum loan can call for less down.
  const x = Math.max(best.x, c.floor / cap)
  const tier = cap > least ? tierFor(spec, x) : null
  return tier && finish(spec, tier, x, cap, c, termsOf(spec, tier, over))
}

/**
 * Lenders cut LTV off at two decimals of a percent before looking up the tier (Fannie Mae Selling
 * Guide B2-1.2-01), so a down payment rounded to whole dollars still counts as a full 20%.
 */
export const LTV_GRACE = 1e-4 - EPS

export function tierFor(spec: SolveSpec, ltv: number, grace = EPS): PricingTier | null {
  for (const t of spec.tiers) if (ltv <= t.ltvHi + grace) return t
  return null
}

/** The highest price at a fixed down payment percentage. */
export const solveAtLtv: (spec: SolveSpec, ltv: number) => Solution = bothSides(atLtv)

function atLtv(spec: SolveSpec, over: boolean, ltv: number): Solution {
  const tier = tierFor(spec, ltv)
  const c = coefficients(spec)
  if (!tier || !(c.room >= 0) || !(c.funds >= 0)) return NO_SOLUTION
  const terms = termsOf(spec, tier, over)
  const caps = ceilings(c, terms, ltv)
  const price = Math.min(caps.income, caps.cash, caps.loanLimit, spec.priceCap ?? Infinity)
  if (!(price >= MIN_PRICE) || ltv * price < c.floor * (1 - EPS)) return NO_SOLUTION
  return finish(spec, tier, ltv, price, c, terms)
}

/** The highest price when the buyer puts down exactly `down` dollars. */
export const solveAtDownPayment: (spec: SolveSpec, down: number) => Solution = bothSides(atDownPayment)

function atDownPayment(spec: SolveSpec, over: boolean, down: number): Solution {
  if (down <= 0) return atLtv(spec, over, 1)
  const c = coefficients(spec)
  if (!(c.room >= 0) || !(c.funds >= 0)) return NO_SOLUTION

  let best: Solution = NO_SOLUTION
  for (const tier of spec.tiers) {
    const terms = termsOf(spec, tier, over)
    const { a, loanRate, limit } = terms
    // With D fixed, L = P - D, so each rule is linear in P.
    const byIncome = c.room === Infinity ? Infinity : (c.room + a * down) / (a + c.perPrice)
    const cashSlope = c.closingRate + loanRate + c.reserves * (a + c.perPrice)
    const cashLeft = c.funds - down * (1 - loanRate - c.reserves * a)
    const byCash = cashSlope === 0 ? (cashLeft >= 0 ? Infinity : 0) : cashLeft / cashSlope
    const byTier = tier.ltvHi >= 1 ? Infinity : down / (1 - tier.ltvHi)
    const price = Math.min(byIncome, byCash, limit + down, byTier, spec.priceCap ?? Infinity)
    if (!Number.isFinite(price) || !(price >= MIN_PRICE) || !(price > best.price)) continue
    // Buying for less than the down payment is a cash purchase; the loan is simply zero.
    const x = Math.max(0, 1 - down / price)
    if (x > 0 && x <= tier.ltvLo + EPS && tier.ltvLo > 0) continue
    if (price < down * (1 - EPS)) continue
    if (c.floor > 0 && x * price < c.floor * (1 - EPS)) continue
    best = finish(spec, tier, x, price, c, terms)
  }
  return best
}

export interface MonthlyCost {
  principalAndInterest: number
  mortgageInsurance: number
  propertyTax: number
  homeInsurance: number
  hoa: number
  total: number
}

export interface CashNeed {
  down: number
  closing: number
  reserves: number
  /** What leaves the bank on closing day. */
  toClose: number
  /** To close plus the reserves that must still be there afterwards. */
  total: number
}

export interface Position {
  price: number
  down: number
  loan: number
  /** Loan balance including any financed up-front fee. */
  balance: number
  financedFee: number
  ltv: number
  annualRate: number
  miRate: number
  mi: MiTerms | null
  monthly: MonthlyCost
  cash: CashNeed
  frontRatio: number
  backRatio: number
}

/** Price a specific purchase. Returns null if no tier of this program allows the LTV. */
export function priceOut(spec: SolveSpec, price: number, down: number, grace = EPS, known?: PricingTier): Position | null {
  const paid = Math.min(Math.max(down, 0), price)
  const loan = price - paid
  const ltv = price > 0 ? loan / price : 0
  const tier = known ?? tierFor(spec, ltv, grace)
  if (!tier) return null

  const financedFee = loan * tier.financedFeeRate
  const balance = loan + financedFee
  const monthly: MonthlyCost = {
    principalAndInterest: balance * paymentFactor(tier.annualRate, spec.termMonths),
    mortgageInsurance: (loan * tier.miRate) / 12,
    propertyTax: price > 0 ? ((spec.taxBase ?? 0) + price * spec.taxRate) / 12 : 0,
    homeInsurance: price > 0 ? (spec.insuranceBase + price * spec.insuranceRate) / 12 : 0,
    hoa: spec.hoaMonthly,
    total: 0,
  }
  monthly.total =
    monthly.principalAndInterest + monthly.mortgageInsurance + monthly.propertyTax + monthly.homeInsurance + monthly.hoa

  const closing = spec.closingFixed + spec.closingRate * price + loanRateAt(spec, tier, loan) * loan
  const reserves = spec.reserveMonths * monthly.total
  const ratio = (n: number) => (spec.monthlyIncome > 0 ? n / spec.monthlyIncome : n > 0 ? Infinity : 0)
  return {
    price, down: paid, loan, balance, financedFee, ltv,
    annualRate: tier.annualRate,
    miRate: tier.miRate,
    mi: loan > 0 && tier.miRate > 0 ? (tier.mi ?? null) : null,
    monthly,
    cash: { down: paid, closing, reserves, toClose: paid + closing, total: paid + closing + reserves },
    frontRatio: ratio(monthly.total),
    backRatio: ratio(monthly.total + spec.monthlyDebts),
  }
}
