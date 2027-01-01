import { describeStart, type StartModel } from '@/engine/start'
import { CountedMoney } from '@/components/suite/CountedMoney'
import { money, moneyWhole, times } from '@/components/suite/format'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { putInAndGrowth, putInLegend, SplitBars } from '@/components/suite/SplitBars'

interface Props { model: StartModel }

/** Who ends with more, first. */
export function Finding({ model }: Props) {
  const { hasMoney, leader, gap } = model
  const [first, second] = !hasMoney ? ['Add an amount', 'to begin.']
    : leader === null ? ['Both end', 'in the same place.']
      : [leader === 'early' ? 'Starting early finishes' : 'Starting late finishes', <><CountedMoney value={gap} /> ahead.</>]
  return (
    <header className="finding" data-testid="finding">
      <p className="eyebrow">02 &mdash; The finding</p>
      <h2 className="finding-title"><span>{first}</span> <em>{second}</em></h2>
      <p className="finding-detail">{describeStart(model, moneyWhole)}</p>
    </header>
  )
}

export function SaverFigures({ model }: Props) {
  return (
    <div className="figures" data-testid="figures">
      {(['early', 'late'] as const).map((id) => {
        const { from, to, monthly, summary } = model[id]
        const name = id === 'early' ? 'Early' : 'Late'
        const facts = [
          ['Invests', `Age ${from} to ${to}`], ['Every month', money(monthly)], ['Put in', moneyWhole(summary.contributed)],
          [summary.growth < 0 ? 'Lost' : 'Growth', moneyWhole(Math.abs(summary.growth))],
          ['Multiple', summary.multiple === null ? '—' : times(summary.multiple)],
        ]
        return (
          <section className="figure-card" key={id} aria-label={name}>
            <p className="figure-name"><SeriesKey series={id === 'early' ? 1 : 0} /><span>{name}</span><span className="figure-rate">At age {model.input.end}</span></p>
            <p className="figure-value"><CountedMoney value={summary.finalBalance} /></p>
            <dl className="figure-list">{facts.map(([term, fact]) => <div key={term}><dt>{term}</dt><dd>{fact}</dd></div>)}</dl>
          </section>
        )
      })}
    </div>
  )
}

export function PutIn({ model }: Props) {
  const { early, late } = model
  const less = late.summary.contributed - early.summary.contributed
  const anyLoss = [early, late].some(({ summary }) => summary.growth < 0)
  return (
    <section className="signature" aria-labelledby="put-in-title">
      <div className="signature-story">
        <p className="eyebrow">Where it comes from</p>
        <h3 id="put-in-title" className="signature-title">What they put in, <em>{anyLoss ? 'and what became of it.' : 'and what time added.'}</em></h3>
        <p className="signature-detail">
          {Math.abs(less) < 0.5 ? 'Both put in the same amount.' : `Early puts in ${moneyWhole(Math.abs(less))} ${less > 0 ? 'less' : 'more'} than Late.`}
          {!anyLoss && early.summary.multiple !== null && late.summary.multiple !== null
            && ` Each dollar from Early becomes ${money(early.summary.multiple)}, and each dollar from Late ${money(late.summary.multiple)}.`}
        </p>
      </div>
      <SplitBars rows={[{ name: 'Early', segments: putInAndGrowth(early.summary) }, { name: 'Late', segments: putInAndGrowth(late.summary) }]} legend={putInLegend(anyLoss)} />
    </section>
  )
}

/** What it takes to catch up, and what each few years of waiting cost someone who never stops. */
export function Waiting({ model }: Props) {
  const { waits, early, late, toMatch, input } = model
  if (early.monthly === 0) return null
  return (
    <section className="signature" aria-labelledby="waiting-title" data-testid="waiting">
      <div className="signature-story">
        <p className="eyebrow">If nobody stopped</p>
        <h3 id="waiting-title" className="signature-title">Every year of waiting <em>{input.ratePct > 0 ? 'has a price.' : 'changes the end.'}</em></h3>
        <p className="signature-detail">
          The table is for someone who invests {moneyWhole(early.monthly)} a month all the way to age {input.end}.
          {` Starting at ${late.from}, it takes ${money(toMatch)} a month to end level with Early, who stopped at ${early.to}.`}
        </p>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="What starting later leaves">
        <table className="table">
          <caption>{model.real ? `In the dollars of age ${early.from}.` : 'Without stopping.'}</caption>
          <thead><tr>{['Start at', 'Put in', `At age ${input.end}`].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>
            {waits.map(({ from, contributed, finalBalance }) => (
              <tr key={from}><th scope="row">{from}</th><td>{moneyWhole(contributed)}</td><td>{moneyWhole(finalBalance)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
