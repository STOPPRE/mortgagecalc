'use client'

import { memo, useMemo, useState } from 'react'
import { percent, usd, type Position } from '@/engine'
import { BillChart, PARTS } from '../charts/BillChart'
import { TableView } from '../charts/TableView'
import { NumberField } from './fields'
import { aLoan, billOf } from './words'

interface Props {
  position: Position
  loanName: string
  termYears: number
  extra: number
  rise: number
  onChange: (change: { extra?: number; rise?: number }) => void
}

/** What the home costs every month until it is paid off, and what each payment is made of. */
export const Bill = memo(function Bill({ position: p, loanName, termYears, extra, rise, onChange }: Props) {
  const [picked, setYear] = useState(1)
  const year = Math.min(picked, termYears)
  const { now, words } = useMemo(() => billOf(p, termYears, extra, rise), [p, termYears, extra, rise])
  const row = now.years[year - 1]
  const parts = PARTS.filter(({ of }) => now.years.some((y) => of(y) > 0)).reverse()
  const owned = p.price > 0 ? (p.price - p.loan - p.financedFee) / p.price : 0

  return (
    <section aria-labelledby="bill" data-testid="bill">
      <h2 id="bill" className="max-w-[48ch] text-2xl font-medium" data-testid="bill-title">{words.title}</h2>
      <div className="mt-2 max-w-[70ch] space-y-1 leading-relaxed text-soft">
        <p>For a {usd(p.price)} home{p.loan > 0 ? ` with ${aLoan(loanName)} at ${percent(p.annualRate)}` : ', paid in cash'}. {words.lines.join(' ')}</p>
      </div>
      <p className="mt-4 text-lg leading-relaxed">
        {p.loan > 0 && (
          <>Pay <NumberField inline label="Extra paid toward the loan each month" kind="money" field="extraMonthly" step={50} value={extra} onChange={(v) => v !== null && onChange({ extra: v })} testId="extra" /> extra a month. </>
        )}
        Let taxes and insurance rise <NumberField inline label="Yearly rise in taxes and insurance" kind="percent" field="yearlyRise" step={0.5} value={rise} onChange={(v) => v !== null && onChange({ rise: v })} testId="rise" /> a year.
      </p>
      {words.saved && <p className="mt-2 font-medium" data-testid="bill-saved">{words.saved}</p>}

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <BillChart years={now.years} owned={owned} year={year} onYear={setYear} />
        <div data-testid="bill-ledger">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-ink pb-1.5">
            <span className="text-lg font-medium">Year {year}</span>
            <span className="text-lg font-medium tabular-nums">{usd(row.total / 12)} a month</span>
          </p>
          <dl>
            {parts.map(({ key, name, fill, of }) => (
              <div key={key} className={`flex flex-wrap items-center justify-between gap-x-4 border-b border-rule py-1.5 ${of(row) > 0 ? '' : 'text-soft'}`}>
                <dt className="flex min-w-0 flex-1 basis-32 items-center gap-2.5"><span aria-hidden className="h-3.5 w-3.5 shrink-0 forced-color-adjust-none" style={{ background: fill }} />{name}</dt>
                <dd className="ml-auto tabular-nums">{usd(of(row) / 12)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm leading-relaxed text-soft">
            The houses show how much of the home is yours if its value never changes. Drag across the years to see each one.
          </p>
        </div>
      </div>
      <TableView
        name="Every year" caption="Average monthly cost and what is still owed, by year" testId="bill-table"
        head={['Year', ...parts.map((q) => q.name), 'A month', 'Still owed']}
        rows={now.years.map((y) => [String(y.year), ...parts.map((q) => usd(q.of(y) / 12)), usd(y.total / 12), usd(y.endBalance)])}
      />
    </section>
  )
})
