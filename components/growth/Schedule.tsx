import { useMemo, useState } from 'react'
import { scheduleRows, type GrowthModel } from '@/engine/growth'
import { roundCents, toCsv } from '@/components/suite/csv'
import { money } from '@/components/suite/format'
import { DownloadIcon } from '@/components/suite/Icons'

const signed = (value: number) => {
  if (Math.abs(value) < 0.005) return money(0)
  return `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** The exact values behind both charts, by year or by month, with a CSV export. */
export function Schedule({ model }: { model: GrowthModel }) {
  const [step, setStep] = useState<'year' | 'month'>('year')
  const [a, b] = model.scenarios
  const rows = useMemo(() => scheduleRows(a.points, b.points, step), [a.points, b.points, step])
  const periodLabel = step === 'year' ? 'Year' : 'Month'

  const onDownload = () => {
    const csv = toCsv(
      [periodLabel, `${a.name} balance`, `${b.name} balance`, `${a.name} put in`, `${b.name} put in`, 'Difference'],
      rows.map((row) => [
        row.period,
        roundCents(row.balanceA),
        roundCents(row.balanceB),
        roundCents(row.contributedA),
        roundCents(row.contributedB),
        roundCents(row.difference),
      ]),
    )
    download(`fincast-schedule-by-${step}.csv`, csv)
  }

  return (
    <section className="schedule" data-testid="schedule" aria-labelledby="schedule-title">
      <div className="schedule-head">
        <div>
          <p className="eyebrow">03 &mdash; The schedule</p>
          <h2 id="schedule-title" className="section-title">
            Every {step}, <em>to the cent.</em>
          </h2>
        </div>
        <div className="schedule-tools">
          <div className="tabs" role="group" aria-label="Schedule detail">
            {(
              [
                ['year', 'By year'],
                ['month', 'By month'],
              ] as const
            ).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={step === value} onClick={() => setStep(value)}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="button" onClick={onDownload}>
            <DownloadIcon />
            Download CSV
          </button>
        </div>
      </div>

      <div className="table-scroll" tabIndex={0} role="region" aria-label={`Balances by ${step}`}>
        <table className="table">
          <caption>
            {model.real ? 'Today’s dollars. ' : ''}
            Difference is {b.name} minus {a.name}.
          </caption>
          <thead>
            <tr>
              <th scope="col">{periodLabel}</th>
              <th scope="col">{a.name}</th>
              <th scope="col">{b.name}</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.month}>
                <th scope="row">{row.period}</th>
                <td>{money(row.balanceA)}</td>
                <td>{money(row.balanceB)}</td>
                <td>{signed(row.difference)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
