import type { LoanLimits } from './programs'
import { RULES } from './rules'

/**
 * What a location changes: property tax, home insurance, loan limits and closing taxes.
 * Tax can bend where an exemption runs out, so costs are split into straight pieces and the solver
 * handles each one exactly.
 */

/** A rate that applies to the part of the price above `exempt`. */
export interface Layer {
  rate: number
  exempt: number
}

/** A rate on the whole price, once it reaches `from`. Crossing the line costs a lump sum. */
export interface Step {
  from: number
  rate: number
  /** Dollars that come on top, where an exemption ends at this price. */
  flat?: number
}

/** A tax that is higher on larger mortgages: from `from` dollars on, `rate` more on all of it. A fee added to the loan counts. */
export interface LoanStep {
  from: number
  rate: number
}

/** What buyers pay in transfer taxes and recording fees. */
export interface DeedTaxes {
  /** Layers that add up. */
  transfer: Layer[]
  /** Taxes on the whole price, lowest first: only the highest one reached applies. */
  steps?: Step[]
}

export interface Place {
  /** County FIPS code, state abbreviation, or 'US'. */
  id: string
  name: string
  state: string | null
  /** What a new buyer would be billed. Layers add up. */
  tax: Layer[]
  /** The same for someone who already lived in the state when its law changed. Only Florida has one. */
  residentTax?: Layer[]
  /** What the typical current owner pays, as a share of home value. */
  ownerTaxRate: number
  /** County insurance level: `premium` dollars a year on a home worth `value`. */
  insurance: { premium: number; value: number }
  limits: LoanLimits
  closing: DeedTaxes & {
    /** Title and settlement, and recording fees where they are in dollars. */
    settlement: number
    /** What grows with the loan in them, above all the lender's title insurance, as a share of it. */
    settlementRate: number
    /** Taxes on the mortgage, as a share of it. A fee added to the loan counts. Someone who pays cash doesn't owe them. */
    loan?: number
    loanStep?: LoanStep
    /** What a first-time buyer pays instead, with a yearly income up to `income`. */
    firstTime?: DeedTaxes & { income: number }
  }
}

export type HomeType = 'house' | 'townhouse' | 'condo'

/**
 * What a policy costs next to a detached house of the same price, measured on Census survey homes in 15
 * states. A condo owner insures the inside of the unit; the association insures the building.
 */
export const HOME_TYPES: Record<HomeType, { label: string; insurance: number }> = {
  house: { label: 'House', insurance: 1 },
  townhouse: { label: 'Townhouse', insurance: 0.76 },
  condo: { label: 'Condo', insurance: 0.54 },
}

export interface Overrides {
  /** Annual share of price. */
  taxRate: number | null
  /** Dollars per year. */
  insurance: number | null
  homeType: HomeType
  /** Share of price, replacing the whole closing-cost estimate. */
  closingRate: number | null
  /** Discount points, as a share of the loan. They come on top of any closing costs. */
  points?: number
  /** Lived in Florida by the end of 2026. */
  floridaResident: boolean
  /** What a first-time buyer earns a year: some places tax them less, up to an income. */
  firstTimeIncome?: number
}

/**
 * Premiums grow more slowly than price: 62% of the county average plus 28% scaled by price. Fitted on
 * 106,784 Census survey homes and checked on 45,802 more in eight other states.
 */
const INSURANCE = { fixed: 0.62, slope: 0.28 }
/** Past this multiple of the county's typical home value, the estimate tends to read low. */
const INSURANCE_READS_LOW_ABOVE = 1.7

const sumLayers = (layers: Layer[], price: number) => layers.reduce((sum, t) => sum + t.rate * Math.max(0, price - t.exempt), 0)

const taxOf = (place: Place, resident: boolean) => (resident && place.residentTax) || place.tax

export const annualTax = (place: Place, price: number, resident = false) => sumLayers(taxOf(place, resident), price)

export function annualInsurance(place: Place, price: number, homeType: HomeType = 'house'): number {
  const { premium, value } = place.insurance
  return premium * HOME_TYPES[homeType].insurance * (INSURANCE.fixed + (INSURANCE.slope * price) / value)
}

/** True when insurers are likely to charge more than the estimate, because the home is far pricier than the typical one in its county. */
export const insuranceReadsLow = (place: Place, price: number) => price > place.insurance.value * INSURANCE_READS_LOW_ABOVE

/** Ownership costs over one stretch of prices, where all of them are straight lines. */
export interface CostPiece {
  from: number
  to: number
  taxRate: number
  taxBase: number
  insuranceBase: number
  insuranceRate: number
  closingFixed: number
  closingRate: number
  /** The first months of tax and insurance, which a lender collects at closing. */
  escrowFixed: number
  escrowRate: number
  /** Closing costs for each dollar borrowed: discount points, and the part of the title fees that grows with the loan. */
  perLoan: number
  /** Taxes on the mortgage, for each dollar of it. */
  mortgageTax: number
  loanStep?: LoanStep
  /** Costs jump where this piece ends, because a tax on the whole price starts there. */
  jump: boolean
}

/** Over one stretch of prices, layers add up to a straight line: base + rate * price. */
function line(layers: Layer[], from: number) {
  const active = layers.filter((t) => t.exempt <= from)
  return { rate: active.reduce((sum, t) => sum + t.rate, 0), base: -active.reduce((sum, t) => sum + t.rate * t.exempt, 0) }
}

/** What this buyer pays in transfer taxes and recording fees. */
export function deedTaxes({ closing }: Place, { firstTimeIncome }: Pick<Overrides, 'firstTimeIncome'>): DeedTaxes {
  const { firstTime } = closing
  return firstTime && firstTimeIncome !== undefined && firstTimeIncome <= firstTime.income ? firstTime : closing
}

export function costPieces(place: Place, over: Overrides): CostPiece[] {
  const taxLayers = over.taxRate === null ? taxOf(place, over.floridaResident) : [{ rate: over.taxRate, exempt: 0 }]
  const { transfer, steps = [] } = over.closingRate === null ? deedTaxes(place, over) : { transfer: [] }
  const bends = Array.from(new Set([...[...taxLayers, ...transfer].map((t) => t.exempt), ...steps.map((t) => t.from)]))
  const starts = [0, ...bends.filter((e) => e > 0).sort((a, b) => a - b)]
  const { value } = place.insurance
  const premium = place.insurance.premium * HOME_TYPES[over.homeType].insurance
  const insuranceBase = over.insurance ?? premium * INSURANCE.fixed
  const insuranceRate = over.insurance === null ? (premium * INSURANCE.slope) / value : 0
  const { prepaidMonths: prepaid } = RULES.closing
  const { loan = 0, loanStep, settlement, settlementRate } = place.closing

  return starts.map((from, i) => {
    const tax = line(taxLayers, from)
    const to = starts[i + 1] ?? Infinity
    const points = over.points ?? 0
    const piece = { from, to, taxRate: tax.rate, taxBase: tax.base, insuranceBase, insuranceRate, jump: steps.some((t) => t.from === to) }
    if (over.closingRate !== null) return { ...piece, closingFixed: 0, closingRate: over.closingRate, escrowFixed: 0, escrowRate: 0, perLoan: points, mortgageTax: 0 }
    const deed = line(transfer, from)
    const { rate = 0, flat = 0 } = steps.filter((t) => t.from <= from).pop() ?? {}
    return {
      ...piece,
      perLoan: points + settlementRate, mortgageTax: loan, ...(loanStep ? { loanStep } : {}),
      closingFixed: settlement + deed.base + flat + (insuranceBase * prepaid.insurance) / 12,
      closingRate: deed.rate + rate + (insuranceRate * prepaid.insurance) / 12,
      escrowFixed: (insuranceBase * prepaid.escrowInsurance + tax.base * prepaid.escrowTax) / 12,
      escrowRate: (insuranceRate * prepaid.escrowInsurance + tax.rate * prepaid.escrowTax) / 12,
    }
  })
}

export const pieceAt = (pieces: CostPiece[], price: number): CostPiece =>
  pieces.find((p) => price < p.to) ?? pieces[pieces.length - 1]
