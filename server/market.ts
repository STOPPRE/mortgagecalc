import savedRates from '@/data/rates.json'
import { INSURANCE_INDEX } from '@/engine/locations'
import { ageOf, currentQuote, LOAN_TERMS, parseAporTable, usDay, type RateQuote, type RatesByTerm } from '@/engine/rates'

/**
 * Market numbers from public feeds that need no key. Each is kept in memory, and if a feed is down
 * the last good copy is used, then the one shipped with the app. The answer always says which week it is from.
 */

export const RATES_URL = 'https://files.ffiec.cfpb.gov/apor/YieldTableFixed.txt'
export const INSURANCE_URL = INSURANCE_INDEX.sourceUrl
const HOUR = 3_600_000

export interface Market {
  weekOf: string
  byTerm: RatesByTerm
  ageDays: number
  /** True when the numbers are old enough to warn about. */
  stale: boolean
  source: string
  sourceUrl: string
  /** Home insurance price index, for moving the 2025 county premiums to today. */
  insuranceIndex: number
  /** The month the index is for (YYYY-MM), and the day it was looked up, which its terms ask us to give. */
  insuranceIndexFrom: { month: string; retrieved: string }
}

export interface Clock {
  now: () => number
  fetch: (url: string, init: RequestInit) => Promise<Response>
}

/** Keeps one good value, refreshes it when it is old, and never lets a failure through. */
function kept<T>(clock: Clock, fallback: T, freshFor: number, load: () => Promise<T>, retryAfter = HOUR / 4) {
  let value = fallback
  let next = 0
  let loading: Promise<void> | null = null
  return async () => {
    if (clock.now() >= next) {
      loading ??= load()
        .then((v) => { value = v; next = clock.now() + freshFor })
        .catch((e) => { next = clock.now() + retryAfter; console.error('Market data:', e instanceof Error ? e.message : e) })
        .finally(() => { loading = null })
      await loading
    }
    return value
  }
}

const toFractions = (percent: Record<string, number>) =>
  Object.fromEntries(LOAN_TERMS.map((t) => [t, Math.round(percent[t] * 1000) / 100_000])) as RatesByTerm
export const SAVED_QUOTE: RateQuote = { weekOf: savedRates.latest.weekOf, byTerm: toFractions(savedRates.latest.percent) }

export function createMarket(clock: Clock) {
  const today = () => usDay(clock.now())
  const get = async (url: string) => {
    // Next would keep the answer from one build for the next one.
    const r = await clock.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6_000), headers: { 'User-Agent': 'home-affordability-calculator' } })
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`)
    return r
  }
  // The whole table is kept, not one row: it can already hold next week's rate, which takes over on its Monday.
  const table = kept<RateQuote[]>(clock, [SAVED_QUOTE], 12 * HOUR, async () => {
    const rows = parseAporTable(await (await get(RATES_URL)).text())
    const newest = currentQuote(rows, today())
    if (!newest || newest.weekOf < SAVED_QUOTE.weekOf) throw new Error('the rate table has no recent row')
    return rows
  })
  const index = kept<typeof INSURANCE_INDEX.latest>(clock, INSURANCE_INDEX.latest, 7 * 24 * HOUR, async () => {
    const body = await (await get(INSURANCE_URL)).json()
    // M13 is a yearly average, not a month.
    const newest = body?.Results?.series?.[0]?.data?.find((d: { period: string }) => /^M(0[1-9]|1[0-2])$/.test(d.period))
    const value = Number(newest?.value)
    // Premiums don't halve or double in a year. Anything else is a rebased or broken series.
    if (!(value > INSURANCE_INDEX.base.value * 0.7 && value < INSURANCE_INDEX.base.value * 1.8 && newest.year)) throw new Error('the insurance index is not usable')
    return { value, month: `${newest.year}-${newest.period.slice(1)}`, retrieved: today() }
    // This feed allows 25 calls a day and changes once a month, so there is no hurry to ask again.
  }, 24 * HOUR)
  return async (): Promise<Market> => {
    const [rows, insurance] = await Promise.all([table(), index()])
    const quote = currentQuote(rows, today()) ?? SAVED_QUOTE
    return {
      ...quote, ...ageOf(quote.weekOf, clock.now()), source: 'CFPB Average Prime Offer Rate', sourceUrl: RATES_URL,
      insuranceIndex: insurance.value, insuranceIndexFrom: { month: insurance.month, retrieved: insurance.retrieved },
    }
  }
}

export const getMarket = createMarket({ now: Date.now, fetch: (url, init) => fetch(url, init) })
