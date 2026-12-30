/**
 * Loan arithmetic. Pure functions, no rounding: callers round for display.
 * Rates are annual fractions (0.065 = 6.5%); terms are in months.
 */

/** Monthly principal and interest per $1 borrowed. Exact at 0% and stable at tiny rates. */
export function paymentFactor(annualRate: number, termMonths: number): number {
  const r = annualRate / 12
  if (r === 0) return 1 / termMonths
  // r / (1 - (1 + r)^-n), written with expm1/log1p so near-zero rates keep their precision.
  return r / -Math.expm1(-termMonths * Math.log1p(r))
}

/** Share of the original balance still owed after `paid` scheduled payments. */
export function balanceFactor(annualRate: number, termMonths: number, paid: number): number {
  if (paid <= 0) return 1
  if (paid >= termMonths) return 0
  const r = annualRate / 12
  if (r === 0) return 1 - paid / termMonths
  // (1 - (1 + r)^-(n - j)) / (1 - (1 + r)^-n)
  const g = Math.log1p(r)
  return Math.expm1(-(termMonths - paid) * g) / Math.expm1(-termMonths * g)
}

/**
 * Average balance over a loan year (1 = first), as a share of the original balance.
 * FHA and USDA charge their annual premium on this average, not on the opening balance.
 */
export function averageBalanceFactor(annualRate: number, termMonths: number, year = 1): number {
  let sum = 0
  for (let m = 0; m < 12; m++) sum += balanceFactor(annualRate, termMonths, (year - 1) * 12 + m)
  return sum / 12
}

/** Rounds a list to whole numbers that still add up to the rounded total. One entry, the largest unless told otherwise, absorbs the difference. */
export function shareOut(parts: number[], absorber = parts.indexOf(Math.max(...parts))): number[] {
  const out = parts.map(Math.round)
  out[absorber] += Math.round(parts.reduce((a, b) => a + b, 0)) - out.reduce((a, b) => a + b, 0)
  return out
}
