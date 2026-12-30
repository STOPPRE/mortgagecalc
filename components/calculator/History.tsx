'use client'

import { memo, useMemo } from 'react'
import { buyingPowerHistory, percent, usd, type Answer, type Place, type RatesByTerm, type Scenario } from '@/engine'
import saved from '@/data/rates.json'
import { HistoryChart } from '../charts/HistoryChart'
import { TableView } from '../charts/TableView'
import { historyTitle, monthName } from './words'

/** Today's buyer at every month's mortgage rate since 1986. Nothing else changes, so this is what rates alone do. */
export const History = memo(function History({ scenario, place, rates, answer }: { scenario: Scenario; place: Place; rates: RatesByTerm; answer: Answer }) {
  const price = answer.best?.price ?? 0
  const { points, best, worst } = useMemo(() => {
    const past = buyingPowerHistory(scenario, place, rates, saved.history).map((p) => ({ ...p, price: Math.floor(p.price + 1e-6) }))
    const points = [...past, { month: 'now', rate: rates[30], price }]
    const at = (better: (a: number, b: number) => boolean) => past.reduce((k, p, i) => (better(p.price, past[k].price) ? i : k), 0)
    return { points, best: at((a, b) => a > b), worst: at((a, b) => a < b) }
  }, [scenario, place, rates, price])
  const [high, low] = [points[best], points[worst]]
  const swing = high.price - low.price

  return (
    <section aria-labelledby="history" data-testid="history">
      <h2 id="history" className="max-w-[62ch] text-2xl font-medium" data-testid="history-title">
        {historyTitle(answer, low.price, high.price)}
      </h2>
      <p className="mt-2 max-w-[70ch] leading-relaxed text-soft">
        The same buyer, at the average 30-year rate of every month since {points[0].month.slice(0, 4)}. Income, savings, taxes and lending rules stay as they are now.
        {swing >= price * 0.01 && ' Shaded is better than today, hatched is worse.'}
      </p>
      <div className="mt-4"><HistoryChart points={points} best={best} worst={worst} /></div>
      <TableView
        name="Every January" caption="Average 30-year rate each January and the price it allows" head={['Month', 'Rate', 'Price']}
        rows={[['Today', percent(rates[30]), usd(price)], ...points.filter((p) => p.month.endsWith('-01')).reverse().map((p) => [monthName(p.month), percent(p.rate), usd(p.price)])]}
      />
    </section>
  )
})
