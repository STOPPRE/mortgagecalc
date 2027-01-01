import {
  checkNumber, DEFAULT_SCENARIO, HOME_TYPES, LOAN_TERMS, parseMoney, parsePercent, PROGRAM_NAMES, RANGES,
  type DownPayment, type HomeType, type LoanTerm, type RangeField, type Scenario,
} from '@/engine'

/**
 * A buyer's numbers, as the part of the page address after the #. Browsers never send that part to a
 * server, so a link can be saved or shared without anyone else seeing it on the way.
 */

export interface Saved {
  scenario: Scenario
  areaId: string | null
  homePrice: number | null
  /** Paid toward the loan every month on top of what is due. */
  extra: number
  /** Percent a year that taxes, insurance and dues go up. */
  rise: number
}

const NUMBERS = {
  income: 'annualIncome', debts: 'monthlyDebts', cash: 'cash', score: 'creditScore', limit: 'debtLimitPercent', reserve: 'reserveMonths',
  rate: 'ratePercent', tax: 'propertyTaxPercent', insurance: 'insurancePerYear', closing: 'closingPercent', hoa: 'hoaPerMonth',
} as const satisfies Record<string, RangeField & keyof Scenario>

const VA: Scenario['va'][] = ['none', 'first', 'later', 'exempt']

const unitOf = (field: RangeField): '$' | '%' | undefined => (RANGES[field] as { unit?: '$' | '%' }).unit
/** Amounts are read back in whole cents, so they are written that way too. */
const cents = (dollars: number) => Math.round(dollars * 100) / 100

export function toHash({ scenario: s, areaId, homePrice, extra, rise }: Saved): string {
  const out = new URLSearchParams()
  for (const [key, field] of Object.entries(NUMBERS)) {
    const value = s[field]
    if (value !== null && value !== DEFAULT_SCENARIO[field]) out.set(key, String(unitOf(field) === '$' ? cents(value) : value))
  }
  if (s.firstTimeBuyer) out.set('first', 'yes')
  if (s.va !== 'none') out.set('va', s.va)
  if (s.usdaArea) out.set('rural', 'yes')
  if (s.floridaResident) out.set('florida', 'yes')
  if (s.homeType !== 'house') out.set('home', s.homeType)
  if (s.termYears !== 30) out.set('term', String(s.termYears))
  if (s.program !== 'best') out.set('loan', s.program)
  // A bare number up to 100 reads as a percent.
  if (s.down.kind !== 'best') out.set('down', s.down.kind === 'percent' ? `${s.down.value}%` : `${s.down.value <= 100 ? '$' : ''}${cents(s.down.value)}`)
  if (areaId && areaId !== 'us') out.set('place', areaId)
  if (homePrice !== null) out.set('price', String(cents(homePrice)))
  if (extra) out.set('extra', String(cents(extra)))
  if (rise) out.set('rise', String(rise))
  return out.toString()
}

/** Reads a link back. Anything missing, out of range or unreadable falls back to the default, one field at a time. */
export const fromHash = (hash: string): Saved => readLink(hash).saved
/** What a link names but nobody can read, in words: "yearly income", "place". Without what `since` names: that has been given by now. */
export function unread(hash: string, since = ''): string[] {
  const given = new URLSearchParams(since)
  return readLink(hash).unread.filter(([key]) => !given.has(key)).map(([, name]) => name)
}

const lowerFirst = (label: string) => label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())

/** People write links by hand too, so amounts are read as they are when typed: 120,000 and $120k as well as 120000. */
function readLink(hash: string): { saved: Saved; unread: [key: string, name: string][] } {
  const from = new URLSearchParams(hash.replace(/^#/, ''))
  const unread: [string, string][] = []
  const part = <T>(key: string, name: string, read: (text: string) => T | null): T | null => {
    const text = from.get(key)?.trim()
    if (!text) return null
    const value = read(text)
    if (value === null) unread.push([key, name])
    return value
  }
  const number = (key: string, field: RangeField) => part(key, lowerFirst(RANGES[field].label), (text) => {
    const unit = unitOf(field)
    const n = unit === '$' ? parseMoney(text) : unit === '%' ? parsePercent(text) : /^\d+(\.\d+)?$/.test(text) ? Number(text) : null
    return n === null || checkNumber(field, n) ? null : n
  })
  const one = <T extends string>(key: string, name: string, allowed: readonly T[]) => part(key, name, (text) => allowed.find((a) => a === text.toLowerCase()) ?? null)
  const yes = (key: string, name: string) => one(key, `answer about ${name}`, ['yes', 'no']) === 'yes'

  const s: Scenario = { ...DEFAULT_SCENARIO }
  for (const [key, field] of Object.entries(NUMBERS)) {
    const value = number(key, field)
    if (value !== null) s[field] = value
  }
  s.firstTimeBuyer = yes('first', 'a first home')
  s.usdaArea = yes('rural', 'a rural area')
  s.floridaResident = yes('florida', 'living in Florida')
  s.va = one('va', 'military benefit', VA) ?? 'none'
  s.homeType = one('home', 'kind of home', Object.keys(HOME_TYPES) as HomeType[]) ?? 'house'
  s.program = one('loan', 'loan type', Object.keys(PROGRAM_NAMES) as (keyof typeof PROGRAM_NAMES)[]) ?? 'best'
  s.termYears = part('term', 'loan length', (text) => LOAN_TERMS.find((t) => String(t) === text) ?? null) ?? (30 satisfies LoanTerm)
  s.down = part('down', 'down payment', readDown) ?? { kind: 'best' }
  // "Austin, TX" is written austin-tx in a link.
  const areaId = part('place', 'place', (text) => /^[a-z0-9-]{2,80}$/.exec(text.toLowerCase().replace(/[^a-z0-9]+/g, '-'))?.[0] ?? null)
  const saved = { scenario: s, areaId, homePrice: number('price', 'homePrice'), extra: number('extra', 'extraMonthly') ?? 0, rise: number('rise', 'yearlyRise') ?? 0 }
  return { saved, unread }
}

/** "10%", "10" and "$45,000" all mean what they look like. A bare number up to 100 is a percent. */
export function readDown(text: string): DownPayment | null {
  const down = typedDown(text)
  return down && down.value <= RANGES[down.kind === 'percent' ? 'downPercent' : 'downDollars'].max ? down : null
}

/** The same, however large, so that a box can say what is wrong with it. */
export function typedDown(text: string): Exclude<DownPayment, { kind: 'best' }> | null {
  const dollars = parseMoney(text)
  const percent = parsePercent(text)
  if (dollars !== null && (dollars > 100 || /[$km]/i.test(text))) return { kind: 'dollars', value: dollars }
  // "40.000" could be 40% or $40,000. With a % sign it can only be a percent.
  return percent !== null && (dollars !== null || /[%/]/.test(text)) ? { kind: 'percent', value: percent } : null
}
