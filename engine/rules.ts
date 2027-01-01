import data from '../data/lending-rules.json'

/** Published lending rules, with sources. The numbers live in data/lending-rules.json. */
export const RULES = data

/** Index of the first floor this score reaches. Floors run from high to low and end at 0. */
function scoreRow(floors: number[], score: number): number {
  const i = floors.findIndex((f) => score >= f)
  return i === -1 ? floors.length - 1 : i
}

const percent = (n: number) => n / 100

export interface PmiBand {
  maxLtv: number
  /** Annual premium as a fraction of the original loan. */
  rate: number
}

/** Private mortgage insurance for each LTV band above 80%. */
export function pmiBands(score: number, termYears: number, debtRatioOver45: boolean): PmiBand[] {
  const { pmi } = RULES
  const row = scoreRow(pmi.scoreFloors, score)
  const premiums = debtRatioOver45 ? pmi.debtRatioOver45 : pmi.debtRatioUpTo45
  const share = termYears > 15 ? 1 : pmi.upTo15Years
  return pmi.ltvCeilings.map((maxLtv, i) => ({ maxLtv, rate: percent(premiums[i][row] * share) }))
}

/**
 * How far this borrower's conventional rate sits from the market benchmark, by LTV band. The
 * agencies charge a one-time fee by score and down payment, and lenders usually fold it into the rate.
 */
export function pricingBands(score: number, termYears: number, highBalance: boolean, condo = false): { maxLtv: number; rateShift: number }[] {
  const { pricingFees: f } = RULES
  const row = scoreRow(f.scoreFloors, score)
  return f.ltvCeilings.map((maxLtv, i) => {
    // The fee by score and down payment is only for terms over 15 years. Large loans and condos cost more at any length.
    const fee = termYears > 15 ? (f.percentOfLoan[row][i] - f.benchmark) / f.pointsPerRatePercent : 0
    return { maxLtv, rateShift: percent(fee + (highBalance ? f.largeLoan[i] : 0) + (condo ? f.condo[i] : 0)) }
  })
}

/** What lenders charge on average for making this kind of loan, without points: dollars, and a share of the loan. */
export function lenderFee(kind: keyof typeof RULES.closing.lender): LenderFee {
  const [fixed, share] = RULES.closing.lender[kind]
  return { fixed, share: percent(share) }
}
export interface LenderFee {
  fixed: number
  share: number
}

export interface FhaBand {
  maxLtv: number
  rate: number
  /** Months the premium lasts. null = the whole loan. */
  months: number | null
}

export function fhaBands(termYears: number, largeLoan: boolean): FhaBand[] {
  const table = termYears > 15 ? RULES.fha.annual.over15Years : RULES.fha.annual.upTo15Years
  return largeLoan ? table.above : table.atOrBelow
}

export function vaFundingFee(use: 'first' | 'later' | 'exempt'): { maxLtv: number; rate: number }[] {
  return use === 'exempt' ? [{ maxLtv: 1, rate: 0 }] : RULES.va.fundingFee[use]
}
