const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  // Said outright, because Node and browsers disagree on what is left out: $400.0K or $400K.
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
})
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const multiple = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** $232,643.24 */
export const money = (value: number) => cents.format(value)
/** $232,643 */
export const moneyWhole = (value: number) => whole.format(value)
/** Axis style: full under 10,000, compact from there. */
export const moneyAxis = (value: number, axisMax: number) => (axisMax < 10_000 ? whole.format(value) : compact.format(value))
/** 78.9% */
export const pct = (value: number) => percent.format(value)
/** 1.79× */
export const times = (value: number) => `${multiple.format(value)}×`
/** 5 -> "5%", -2.5 -> "−2.5%" */
export const rateLabel = (ratePct: number) => `${ratePct < 0 ? '−' : ''}${Math.abs(ratePct)}%`
