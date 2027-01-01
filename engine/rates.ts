/**
 * Reads the federal Average Prime Offer Rate (APOR) table, the CFPB's weekly benchmark for what
 * well-qualified borrowers pay. Pipe-delimited text: a Monday date, then one rate per loan term
 * from 1 to 50 years.
 */

export const LOAN_TERMS = [10, 15, 20, 30] as const
export type LoanTerm = (typeof LOAN_TERMS)[number]

/** Annual rates as fractions, by loan term in years. */
export type RatesByTerm = Record<LoanTerm, number>

export function shiftMarket(rates: RatesByTerm, by: number): RatesByTerm {
  const move = (r: number) => Math.max(0, r + by)
  return { 10: move(rates[10]), 15: move(rates[15]), 20: move(rates[20]), 30: move(rates[30]) }
}

export interface RateQuote {
  /** The Monday this week's rates took effect, YYYY-MM-DD. */
  weekOf: string
  byTerm: RatesByTerm
}

/** Anything outside this is a broken file, not a mortgage market. */
const plausible = (percent: number) => percent >= 1 && percent <= 25

function parseRow(line: string): RateQuote | null {
  const cells = line.split('|').map((c) => c.trim())
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cells[0] ?? '')
  if (!date) return null
  const byTerm = {} as RatesByTerm
  for (const term of LOAN_TERMS) {
    const percent = Number(cells[term] || NaN)
    if (!plausible(percent)) return null
    byTerm[term] = Math.round(percent * 1000) / 100_000
  }
  return { weekOf: `${date[3]}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}`, byTerm }
}

/** Every readable week, oldest first. Header lines and damaged rows are skipped. */
export function parseAporTable(text: string): RateQuote[] {
  return text
    .split(/\r?\n/)
    .map(parseRow)
    .filter((r): r is RateQuote => r !== null)
    .sort((a, b) => a.weekOf.localeCompare(b.weekOf))
}

const US_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
/** The date on the US East Coast, as 2026-12-27. In London it is already Monday while it is still Sunday evening there. */
export const usDay = (now: number) => US_DAY.format(now)

/** The week in force on `today`. The file can already hold next week's row, which must not be used yet. */
export function currentQuote(table: RateQuote[], today: string): RateQuote | null {
  let found: RateQuote | null = null
  for (const row of table) if (row.weekOf <= today && (!found || row.weekOf >= found.weekOf)) found = row
  return found
}

/** Whole days from one YYYY-MM-DD date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/** After this many days the table should have been replaced twice. */
const STALE_AFTER_DAYS = 14
/** How many days ago a week began, and whether its rates are old enough to warn about. */
export function ageOf(weekOf: string, now: number) {
  const ageDays = Math.max(0, daysBetween(weekOf, usDay(now)))
  return { ageDays, stale: ageDays > STALE_AFTER_DAYS }
}
