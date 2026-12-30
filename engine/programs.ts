import type { RatesByTerm, LoanTerm } from './rates'
import { averageBalanceFactor } from './math'
import { fhaBands, lenderFee, pmiBands, pricingBands, RULES, vaFundingFee, type LenderFee } from './rules'
import type { PricingTier } from './solver'

export type ProgramId = 'conventional' | 'fha' | 'va' | 'usda' | 'jumbo' | 'cash'

export const PROGRAM_NAMES: Record<ProgramId, string> = {
  conventional: 'Conventional', fha: 'FHA', va: 'VA', usda: 'USDA', jumbo: 'Jumbo', cash: 'All cash',
}

/** For the middle of a sentence. */
export const LOAN_NAMES: Record<ProgramId, string> = {
  conventional: 'conventional loan', fha: 'FHA loan', va: 'VA loan', usda: 'USDA loan', jumbo: 'jumbo loan', cash: 'all-cash purchase',
}

/** "an FHA loan", "a VA loan". */
export const aLoan = (id: ProgramId) => `${id === 'fha' || id === 'cash' ? 'an' : 'a'} ${LOAN_NAMES[id]}`

/** The parts of a buyer that decide which loans they can get, and at what price. */
export interface Borrower {
  annualIncome: number
  creditScore: number
  firstTimeBuyer: boolean
  va: 'none' | 'first' | 'later' | 'exempt'
  usdaArea: boolean
  /** Attached condos cost more on a conventional loan. */
  condo: boolean
  /** The most of their income the buyer wants to commit to housing plus debts. Fraction. */
  debtLimit: number
  termYears: LoanTerm
  /** A rate the buyer was quoted. Used as is, for every loan type. Fraction. */
  rate: number | null
}

export interface LoanLimits {
  /** National limit before high-cost increases (higher in Alaska and Hawaii). */
  baseline: number
  conforming: number
  fha: number
}

/**
 * One price list within a program. Some costs depend on the answer itself (mortgage insurance rises
 * past a 45% debt ratio, FHA premiums rise on large loans), so each version is solved on its own and
 * the best result wins. That keeps every solve exact.
 */
export interface PriceSheet {
  /** False where this version can't differ from a simpler one, for example high-balance pricing in a standard county. */
  applies: (l: LoanLimits) => boolean
  frontEnd: number | null
  backEnd: number | null
  limit: (l: LoanLimits) => number | null
  floor: (l: LoanLimits) => number
  /** Costlier pricing meant for loans above this size. Smaller ones belong to an earlier sheet, which charges less. */
  above?: (l: LoanLimits) => number
  tiers: PricingTier[]
  /** null = there is no loan, and so no lender. */
  lender: LenderFee | null
}

export interface Program {
  id: ProgramId
  /** Cheapest first. Empty when the buyer can't use this program. */
  sheets: PriceSheet[]
  /** For a buyer who could borrow but turns out not to need it: the same limits, and none of a lender's costs. */
  paid?: PriceSheet
  unavailable: string | null
  /** Households earning more than this can't use the program at all. */
  incomeCeiling?: number
}

const none = (id: ProgramId, unavailable: string): Program => ({ id, sheets: [], unavailable })
const noFloor = () => 0
const always = () => true

/** Merge the LTV breakpoints of several tables into one run of bands, stopping at maxLtv. */
function cuts(maxLtv: number, ...tables: { maxLtv: number }[][]): number[] {
  const all = new Set([maxLtv, ...tables.flat().map((b) => b.maxLtv).filter((x) => x < maxLtv)])
  return Array.from(all).sort((a, b) => a - b)
}

const band = <T extends { maxLtv: number }>(table: T[], ltv: number): T => table.find((b) => ltv <= b.maxLtv) ?? table[table.length - 1]

function tiers(edges: number[], price: (ltv: number) => Omit<PricingTier, 'ltvLo' | 'ltvHi'>): PricingTier[] {
  return edges.map((hi, i) => ({ ltvLo: i === 0 ? 0 : edges[i - 1], ltvHi: hi, ...price(hi) }))
}

function conventional(b: Borrower, base: number): Program {
  const r = RULES.conventional
  if (b.creditScore < r.minScore) return none('conventional', `Needs a credit score of at least ${r.minScore}.`)

  const sheet = (highBalance: boolean, over45: boolean): PriceSheet => {
    const top = b.firstTimeBuyer && !highBalance ? r.maxLtvFirstTimeBuyer : r.maxLtv
    const pmi = pmiBands(b.creditScore, b.termYears, over45)
    const pricing = pricingBands(b.creditScore, b.termYears, highBalance, b.condo)
    return {
      applies: highBalance ? (l) => l.conforming > l.baseline : always,
      frontEnd: null,
      backEnd: Math.min(b.debtLimit, over45 ? r.debtRatioCap : r.debtRatioCompensated),
      limit: (l) => (highBalance ? l.conforming : Math.min(l.baseline, l.conforming)),
      floor: noFloor,
      above: highBalance ? (l) => l.baseline : undefined,
      lender: lenderFee('conventional'),
      tiers: tiers(cuts(top, [{ maxLtv: 0.8 }], pmi, b.rate === null ? pricing : []), (ltv) => {
        const premium = ltv > 0.8 ? band(pmi, ltv).rate : 0
        return {
          annualRate: b.rate ?? base + band(pricing, ltv).rateShift,
          miRate: premium,
          financedFeeRate: 0,
          mi: premium ? { annualRate: premium, basis: 'original', end: { kind: 'ltv', share: 0.78 } } : undefined,
        }
      }),
    }
  }
  const ratios = b.debtLimit > r.debtRatioCompensated ? [false, true] : [false]
  return { id: 'conventional', unavailable: null, sheets: [false, true].flatMap((high) => ratios.map((over) => sheet(high, over))) }
}

function fha(b: Borrower, base: number): Program {
  const r = RULES.fha
  if (b.creditScore < r.minScore) return none('fha', `Needs a credit score of at least ${r.minScore}.`)
  const top = b.creditScore >= r.scoreForLowDown ? r.maxLtv : r.maxLtvLowScore
  const rate = b.rate ?? base + RULES.rateSpread.fha / 100
  const months = b.termYears * 12
  const sheet = (large: boolean): PriceSheet => {
    const table = fhaBands(b.termYears, large)
    return {
      applies: large ? (l) => l.fha > r.largeLoan : always,
      frontEnd: null,
      backEnd: Math.min(b.debtLimit, r.debtRatioCap),
      limit: (l) => (large ? l.fha : Math.min(l.fha, r.largeLoan)),
      floor: noFloor,
      above: large ? () => r.largeLoan : undefined,
      lender: lenderFee('fha'),
      tiers: tiers(cuts(top, table), (ltv) => {
        const premium = band(table, ltv)
        return {
          annualRate: rate,
          miRate: premium.rate * averageBalanceFactor(rate, months),
          financedFeeRate: r.upfront,
          mi: {
            annualRate: premium.rate, basis: 'averageBalance',
            end: premium.months === null ? { kind: 'never' } : { kind: 'months', months: premium.months },
          },
        }
      }),
    }
  }
  return { id: 'fha', unavailable: null, sheets: [sheet(false), sheet(true)] }
}

function va(b: Borrower, base: number): Program {
  if (b.va === 'none') return none('va', 'For veterans, service members and some surviving spouses.')
  const fees = vaFundingFee(b.va)
  return {
    id: 'va', unavailable: null,
    sheets: [{
      applies: always,
      frontEnd: null,
      backEnd: Math.min(b.debtLimit, RULES.va.debtRatioCap),
      limit: () => null,
      floor: noFloor,
      lender: lenderFee('va'),
      tiers: tiers(fees.map((f) => f.maxLtv), (ltv) => ({
        annualRate: b.rate ?? base + RULES.rateSpread.va / 100, miRate: 0, financedFeeRate: band(fees, ltv).rate,
      })),
    }],
  }
}

function usda(b: Borrower, base: number): Program {
  const r = RULES.usda
  if (!b.usdaArea) return none('usda', 'Only for homes in areas USDA counts as rural.')
  if (b.termYears !== r.termYears) return none('usda', `USDA loans run ${r.termYears} years.`)
  if (b.annualIncome > r.incomeLimit5to8) return none('usda', 'Household income is over the usual USDA limit.')
  const rate = b.rate ?? base + RULES.rateSpread.usda / 100
  // The fee is 1% of the loan after the fee is added, so it is slightly over 1% of the base loan.
  const fee = 1 / (1 - r.upfrontOfTotal) - 1
  const annual = r.annual * (1 + fee)
  return {
    id: 'usda', unavailable: null, incomeCeiling: r.incomeLimit5to8,
    sheets: [{
      applies: always,
      frontEnd: r.housingRatio,
      backEnd: Math.min(b.debtLimit, r.debtRatio),
      limit: () => null,
      floor: noFloor,
      lender: lenderFee('usda'),
      tiers: tiers([1], () => ({
        annualRate: rate, miRate: annual * averageBalanceFactor(rate, r.termYears * 12), financedFeeRate: fee,
        mi: { annualRate: annual, basis: 'averageBalance', end: { kind: 'never' } },
      })),
    }],
  }
}

function jumbo(b: Borrower, base: number): Program {
  const r = RULES.jumbo
  if (b.creditScore < r.minScore) return none('jumbo', `Lenders usually want a credit score of ${r.minScore} or more.`)
  return {
    id: 'jumbo', unavailable: null,
    sheets: [{
      applies: always,
      frontEnd: null,
      backEnd: Math.min(b.debtLimit, r.debtRatioCap),
      limit: () => null,
      floor: (l) => l.conforming,
      lender: lenderFee('conventional'),
      tiers: tiers([r.maxLtv], () => ({ annualRate: b.rate ?? base + RULES.rateSpread.jumbo / 100, miRate: 0, financedFeeRate: 0 })),
    }],
  }
}

/** A purchase without a loan. */
const paidInFull = (frontEnd: number | null, backEnd: number | null): PriceSheet => ({
  applies: always, frontEnd, backEnd, limit: () => null, floor: noFloor, lender: null,
  tiers: [{ ltvLo: 0, ltvHi: 0, annualRate: 0, miRate: 0, financedFeeRate: 0 }],
})

/** Buying without a loan on purpose: only the cash has to stretch. */
const cash: Program = { id: 'cash', unavailable: null, sheets: [paidInFull(null, null)] }

/** The most a program lets housing and debts take, over all its versions, holds without a loan too. */
const orPaid = (p: Program): Program => (
  p.unavailable ? p : { ...p, paid: paidInFull(p.sheets[0].frontEnd, Math.max(...p.sheets.map((x) => x.backEnd!))) }
)

/** The smallest share of the price a loan lets the buyer put down. */
export const leastShareDown = (p: Program) => 1 - Math.max(...p.sheets.flatMap((x) => x.tiers.map((t) => t.ltvHi)))

/** The same in dollars, for one home. A loan of this size can call for more than a small one does. null = no down payment makes it the right size. */
export function leastDown(p: Program, limits: LoanLimits, price: number): number | null {
  const downs = p.sheets.filter((x) => x.applies(limits)).flatMap((x) => {
    const loan = Math.min(x.limit(limits) ?? Infinity, price * Math.max(...x.tiers.map((t) => t.ltvHi)))
    return loan > (x.above?.(limits) ?? -1) && loan >= x.floor(limits) ? [price - loan] : []
  })
  return downs.length ? Math.min(...downs) : null
}

/** Every way this buyer could pay, whether or not it is open to them. */
export function buildPrograms(b: Borrower, market: RatesByTerm): Program[] {
  const base = market[b.termYears]
  return [conventional(b, base), fha(b, base), va(b, base), usda(b, base)].map(orPaid).concat(jumbo(b, base), cash)
}
