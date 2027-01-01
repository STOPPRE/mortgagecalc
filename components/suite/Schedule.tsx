import { DownloadIcon } from './Icons'

export type Step = 'year' | 'month'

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

/** The exact values behind the charts, by year or by month, with a CSV export. */
export function Schedule({ eyebrow, step, onStep, caption, period, columns, rows, file, csv }: {
  eyebrow: string
  step: Step
  onStep: (step: Step) => void
  caption: string
  /** The first column, if it isn't the year or the month. */
  period?: string
  /** Without the first one, which is the year or the month. */
  columns: string[]
  rows: (string | number)[][]
  /** In the name of the file. */
  file: string
  csv: () => string
}) {
  return (
    <section className="schedule" data-testid="schedule" aria-labelledby="schedule-title">
      <div className="schedule-head">
        <div>
          <p className="eyebrow">{eyebrow}</p>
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
              <button key={value} type="button" aria-pressed={step === value} onClick={() => onStep(value)}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="button" onClick={() => download(`fincast-${file}-by-${step}.csv`, csv())}>
            <DownloadIcon />
            Download CSV
          </button>
        </div>
      </div>

      <div className="table-scroll" tabIndex={0} role="region" aria-label={`Amounts by ${step}`}>
        <table className="table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">{period ?? (step === 'year' ? 'Year' : 'Month')}</th>
              {columns.map((name, i) => <th scope="col" key={i}>{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(([first, ...cells]) => (
              <tr key={first}>
                <th scope="row">{first}</th>
                {cells.map((cell, i) => <td key={i}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
