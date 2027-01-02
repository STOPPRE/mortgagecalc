import { startTransition, useEffect, useState } from 'react'
import { ageOf, LOAN_TERMS } from '@/engine'
import type { Market } from '@/server/market'
import { findPlaces } from './places'

declare global {
  /** The server's answer to the question in app/(mortgage)/mortgage/page.tsx. Null if there is none. */
  interface Window { marketNow?: Promise<Market | null> }
}

/** What the page has or what the server answered, whichever is newer. A server that can't reach a feed may answer with an older copy. */
export function newest(have: Market, found: Market | null | undefined, now: number): Market {
  const rates = found && found.weekOf >= have.weekOf ? found : have
  const index = found && found.insuranceIndexFrom.retrieved >= have.insuranceIndexFrom.retrieved ? found : have
  // The same numbers stay the same object, or the whole page would be worked out again for nothing.
  const moved = LOAN_TERMS.some((t) => rates.byTerm[t] !== have.byTerm[t])
  return {
    ...have, weekOf: rates.weekOf, byTerm: moved ? rates.byTerm : have.byTerm, ...ageOf(rates.weekOf, now),
    insuranceIndex: index.insuranceIndex, insuranceIndexFrom: index.insuranceIndexFrom,
  }
}

/**
 * The page is made once, when the site is built, so that it opens at once even if the server was asleep. Its rates are from that day.
 * This week's come from the server a moment later, and then all numbers move to them together.
 */
export function useMarket(stored: Market): Market {
  const [market, setMarket] = useState(stored)
  useEffect(() => {
    const stop = new AbortController()
    void (async () => {
      const found = await window.marketNow
      if (stop.signal.aborted) return
      startTransition(() => setMarket(newest(stored, found, Date.now())))
      // A server that has just started needs a moment to load the places. So it does that now, and not when someone searches.
      await findPlaces('', stop.signal).catch(() => {})
    })()
    return () => stop.abort()
  }, [stored])
  return market
}
