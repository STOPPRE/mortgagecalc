import type { Place } from './place'
import { buildPrograms } from './programs'
import { shiftMarket, type RatesByTerm } from './rates'
import { borrowerOf, maxPrice, type Scenario } from './scenario'

/**
 * Buying power through time: today's buyer, dropped into another month's mortgage rates.
 * Only the rate changes. Income, savings, taxes, insurance and lending rules stay as they are now,
 * so the line shows what rates alone do.
 */

export interface HistoryPoint {
  /** YYYY-MM */
  month: string
  /** Market 30-year rate that month, as a fraction. */
  rate: number
  price: number
}

export interface MonthlyRates {
  /** First month, YYYY-MM. */
  start: string
  /** One value per month, in percent. */
  percent: number[]
}

export function monthAt(start: string, index: number): string {
  const [y, m] = start.split('-').map(Number)
  const n = y * 12 + (m - 1) + index
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
}

/** The average for the month that lies this many years before a date (YYYY-MM-DD). null = not in the record. */
export function rateYearsBefore({ start, percent }: MonthlyRates, date: string, years: number): number | null {
  const months = (text: string) => { const [y, m] = text.split('-').map(Number); return y * 12 + m }
  return percent[months(date) - years * 12 - months(start)] ?? null
}

/** Each month moves the whole market by the same amount, so every loan type keeps its gap to the benchmark. */
export function buyingPowerHistory(s: Scenario, place: Place, rates: RatesByTerm, history: MonthlyRates): HistoryPoint[] {
  return history.percent.map((percent, i) => {
    const rate = percent / 100
    const shift = rate - rates[30]
    const then = s.ratePercent === null ? s : { ...s, ratePercent: Math.max(0, s.ratePercent + shift * 100) }
    const programs = buildPrograms(borrowerOf(then), shiftMarket(rates, shift))
    return { month: monthAt(history.start, i), rate, price: maxPrice(then, place, programs).solution.price }
  })
}
