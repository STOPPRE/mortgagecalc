import rules from '@/data/lending-rules.json'
import type { Place } from '@/engine/place'
import type { ProgramId } from '@/engine/programs'
import type { Scenario } from '@/engine/scenario'

/**
 * A stand-in loan officer for the tests. It decides one application at a time, straight from the
 * published rules, and shares no code with the engine: only the rules file. If the engine and this
 * file agree on thousands of random buyers, a mistake would have to be made twice, in two styles.
 */

export interface Decision {
  approved: boolean
  why: string[]
  housing: number
  cashNeeded: number
  rate: number
}

/** Textbook annuity payment, built by summing discount factors instead of using the closed form. */
const factorCache = new Map<string, number>()
function payment(principal: number, yearlyRate: number, months: number): number {
  const key = `${yearlyRate}|${months}`
  let annuity = factorCache.get(key)
  if (annuity === undefined) {
    annuity = 0
    let discount = 1
    for (let i = 0; i < months; i++) annuity += (discount /= 1 + yearlyRate / 12)
    if (factorCache.size > 5000) factorCache.clear()
    factorCache.set(key, annuity)
  }
  return principal / annuity
}

/** First-year average balance per $1, by walking the loan forward month by month. */
function firstYearAverage(yearlyRate: number, months: number): number {
  const pay = payment(1, yearlyRate, months)
  let balance = 1
  let sum = 0
  for (let i = 0; i < 12; i++) {
    sum += balance
    balance = balance * (1 + yearlyRate / 12) - pay
  }
  return sum / 12
}

const pickRow = (floors: number[], score: number) => { let i = 0; while (score < floors[i]) i++; return i }
const pickCol = (ceilings: number[], ltv: number) => { let i = 0; while (ltv > ceilings[i] + 1e-9) i++; return i }

export function yearlyTax(place: Place, s: Scenario, price: number): number {
  if (s.propertyTaxPercent !== null) return (price * s.propertyTaxPercent) / 100
  let tax = 0
  for (const layer of s.floridaResident && place.residentTax ? place.residentTax : place.tax) if (price > layer.exempt) tax += (price - layer.exempt) * layer.rate
  return tax
}

export function yearlyInsurance(place: Place, s: Scenario, price: number): number {
  if (s.insurancePerYear !== null) return s.insurancePerYear
  const policy = s.homeType === 'condo' ? 0.54 : s.homeType === 'townhouse' ? 0.76 : 1
  return policy * (place.insurance.premium * 0.62 + place.insurance.premium * 0.28 * (price / place.insurance.value))
}

/** What lenders charge for making a loan: dollars, and percent of the loan. */
const CHARGES: Record<ProgramId, [number, number]> = { conventional: [1_480, 0.06], jumbo: [1_480, 0.06], fha: [1_700, 0.07], va: [690, 0.04], usda: [1_390, 0.02], cash: [0, 0] }

/** Itemized the way a closing statement is. Whatever a lender charges, a purchase without a loan doesn't have. */
export function closingCosts(place: Place, s: Scenario, price: number, loan: number, program: ProgramId = 'conventional', feeOnTop = 0): number {
  const points = (loan * s.pointsPercent) / 100
  if (s.closingPercent !== null) return (price * s.closingPercent) / 100 + points
  let bill = points + place.closing.settlement + yearlyInsurance(place, s, price)
  // Some places tax first-time buyers less, if they don't earn too much.
  const newcomer = place.closing.firstTime
  const deed = newcomer && s.firstTimeBuyer && !(s.annualIncome > newcomer.income) ? newcomer : place.closing
  for (const step of deed.transfer) if (price > step.exempt) bill += (price - step.exempt) * step.rate
  // Taxes on the whole price: the highest line the price has reached sets the rate for every dollar.
  let whole = 0
  let lump = 0
  for (const line of deed.steps ?? []) if (price >= line.from) [whole, lump] = [line.rate, line.flat ?? 0]
  bill += price * whole + lump
  // The tax on the mortgage is on every dollar it secures, the lender's own fee included, and a large one can cost more for all of them.
  const mortgage = loan + feeOnTop
  bill += mortgage * (place.closing.loan ?? 0)
  if (place.closing.loanStep && mortgage >= place.closing.loanStep.from) bill += mortgage * place.closing.loanStep.rate
  if (loan > 0) {
    // The lender's own charges, its title insurance, and the first months of the account that pays insurance and tax.
    const [dollars, percent] = CHARGES[program]
    bill += dollars + (loan * percent) / 100 + loan * place.closing.settlementRate
    bill += yearlyInsurance(place, s, price) / 6 + yearlyTax(place, s, price) / 3
  }
  return bill
}

/** Exactly half a cent too much still passes, whichever way the computer rounds that. */
const HALF_A_CENT = 0.005003

/** `typed`: lenders cut LTV off after two decimals of a percent, so that a down payment in whole dollars still counts as 20%. */
export function apply(program: ProgramId, s: Scenario, place: Place, marketPercent: number, price: number, down: number, slack = HALF_A_CENT, typed = false): Decision {
  const why: string[] = []
  const months = s.termYears * 12
  const loan = price - down
  const ltv = typed ? Math.floor((loan / price) * 1e4 + 1e-5) / 1e4 : loan / price
  const income = s.annualIncome / 12
  // Half a cent by default. Anything looser hides real errors on a million-dollar home.
  const over = (a: number, b: number) => a > b + slack

  let rate = marketPercent
  let maxLtv = 1
  let feeOnTop = 0
  let monthlyMi = 0
  let ratio = s.debtLimitPercent / 100
  let housingRatio: number | null = null
  let addOnPast45 = 0
  const { conforming, baseline, fha: fhaLimit } = place.limits

  if (program === 'conventional') {
    if (s.creditScore < 600) why.push('score')
    const high = over(loan, baseline)
    maxLtv = s.firstTimeBuyer && !high ? 0.97 : 0.95
    if (over(loan, conforming)) why.push('loan too big')
    ratio = Math.min(ratio, 0.5)
    if (ltv <= maxLtv + 1e-9) {
      const fees = rules.pricingFees
      const col = pickCol(fees.ltvCeilings, ltv)
      if (s.termYears > 15) rate += (fees.percentOfLoan[pickRow(fees.scoreFloors, s.creditScore)][col] - 0.625) / 5
      if (high) rate += fees.largeLoan[col]
      if (s.homeType === 'condo') rate += ltv > 0.75 + 1e-9 ? 0.15 : 0.08
      if (ltv > 0.8 + 1e-9) {
        const row = pickRow(rules.pmi.scoreFloors, s.creditScore)
        const band = pickCol(rules.pmi.ltvCeilings, ltv)
        const yearly = loan * (s.termYears > 15 ? 0.01 : 0.0073)
        monthlyMi = (yearly * rules.pmi.debtRatioUpTo45[band][row]) / 12
        addOnPast45 = (yearly * rules.pmi.debtRatioOver45[band][row]) / 12 - monthlyMi
      }
    }
  } else if (program === 'fha') {
    if (s.creditScore < 500) why.push('score')
    maxLtv = s.creditScore >= 580 ? 0.965 : 0.9
    if (over(loan, fhaLimit)) why.push('loan too big')
    ratio = Math.min(ratio, 0.5)
    rate -= 0.3
    feeOnTop = loan * 0.0175
    const book = s.termYears > 15 ? rules.fha.annual.over15Years : rules.fha.annual.upTo15Years
    const table = over(loan, 726_200) ? book.above : book.atOrBelow
    const row = table.find((t) => ltv <= t.maxLtv + 1e-9)
    if (row) monthlyMi = (loan * row.rate * firstYearAverage(s.ratePercent === null ? rate / 100 : s.ratePercent / 100, months)) / 12
  } else if (program === 'va') {
    if (s.va === 'none') why.push('not a veteran')
    ratio = Math.min(ratio, 0.5)
    rate -= 0.3
    const fee = s.va === 'exempt' ? 0 : ltv <= 0.9 + 1e-9 ? 0.0125 : ltv <= 0.95 + 1e-9 ? 0.015 : s.va === 'later' ? 0.033 : 0.0215
    feeOnTop = loan * fee
  } else if (program === 'usda') {
    if (!s.usdaArea || s.termYears !== 30 || s.annualIncome > 162_100) why.push('not eligible')
    ratio = Math.min(ratio, 0.41)
    housingRatio = 0.29
    rate -= 0.3
    const total = loan / 0.99
    feeOnTop = total - loan
    monthlyMi = (total * 0.0035 * firstYearAverage(s.ratePercent === null ? rate / 100 : s.ratePercent / 100, months)) / 12
  } else if (program === 'jumbo') {
    if (s.creditScore < 700) why.push('score')
    maxLtv = 0.8
    ratio = Math.min(ratio, 0.43)
    if (over(conforming, loan)) why.push('loan too small')
  } else {
    maxLtv = 0
  }

  if (s.ratePercent !== null) rate = s.ratePercent
  if (ltv > maxLtv + 1e-9) why.push('down payment too small')

  const costs = (yearlyTax(place, s, price) + yearlyInsurance(place, s, price)) / 12 + s.hoaPerMonth
  let housing = payment(loan + feeOnTop, rate / 100, months) + monthlyMi + costs
  if (program !== 'cash') {
    if (addOnPast45 && over(housing + s.monthlyDebts, 0.45 * income)) housing += addOnPast45
    if (over(housing + s.monthlyDebts, ratio * income)) why.push('debt ratio')
    if (housingRatio !== null && over(housing, housingRatio * income)) why.push('housing ratio')
  }

  const closing = closingCosts(place, s, price, loan, program, feeOnTop)
  const cashNeeded = down + closing + s.reserveMonths * housing
  if (over(cashNeeded, s.cash)) why.push('cash')
  return { approved: why.length === 0, why, housing, cashNeeded, rate }
}

export const PROGRAMS: ProgramId[] = ['conventional', 'fha', 'va', 'usda', 'jumbo', 'cash']

/** Try many down payments, including both sides of every published LTV step. */
export function anyApproval(program: ProgramId, s: Scenario, place: Place, market: number, price: number, steps = 160): number | null {
  const edges = [0.3, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.965, 0.97, 1]
  const downs: number[] = []
  for (let i = 0; i <= steps; i++) downs.push((price * i) / steps)
  for (const e of edges) downs.push(price * (1 - e), price * (1 - e - 2e-6))
  for (const size of [place.limits.conforming, place.limits.baseline, place.limits.fha, 726_200]) downs.push(price - size, price - size * (1 + 2e-8))
  // Every fee a lender may add to the balance: none, FHA's, the VA's five and the USDA's.
  const line = place.closing.loanStep?.from
  if (line) for (const fee of [0, 0.0175, 0.0125, 0.015, 0.0215, 0.033, 1 / 0.99 - 1]) downs.push(price - line / (1 + fee), price - line / (1 + fee) + 0.01)
  for (const d of downs) if (d >= 0 && d <= price && apply(program, s, place, market, price, d, 0).approved) return d
  return null
}

/** The same for this buyer: at the down payment they typed, or at any at all. Someone paying cash has none to choose, and one who pays it all down has no loan. */
export function approval(program: ProgramId, s: Scenario, place: Place, market: number, price: number): number | null {
  if (s.down.kind === 'best' || program === 'cash') return anyApproval(program, s, place, market, price)
  const down = s.down.kind === 'percent' ? (price * s.down.value) / 100 : s.down.value
  return down < price && apply(program, s, place, market, price, down, 0).approved ? down : null
}
