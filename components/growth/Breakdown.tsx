import type { GrowthModel } from '@/engine/growth'
import { CountedMoney } from '@/components/suite/CountedMoney'
import { moneyWhole, pct, rateLabel, times } from '@/components/suite/format'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { SplitBars, type BarRow } from '@/components/suite/SplitBars'

/** Final balance, then how it splits into money put in and growth. */
export function ScenarioFigures({ model }: { model: GrowthModel }) {
  return (
    <div className="figures" data-testid="figures">
      {model.scenarios.map((scenario) => {
        const { summary } = scenario
        return (
          <section className="figure-card" key={scenario.index} aria-label={scenario.name}>
            <p className="figure-name">
              <SeriesKey series={scenario.index} />
              <span>{scenario.name}</span>
              <span className="figure-rate">{rateLabel(scenario.ratePct)} a year</span>
            </p>
            <p className="figure-value">
              <CountedMoney value={summary.finalBalance} />
            </p>
            <dl className="figure-list">
              <div>
                <dt>Put in</dt>
                <dd>{moneyWhole(summary.contributed)}</dd>
              </div>
              <div>
                <dt>{summary.growth < 0 ? 'Lost' : 'Growth'}</dt>
                <dd>{moneyWhole(Math.abs(summary.growth))}</dd>
              </div>
              <div>
                <dt>Return on money put in</dt>
                <dd>{summary.roi === null ? '—' : pct(summary.roi)}</dd>
              </div>
              <div>
                <dt>Multiple</dt>
                <dd>{summary.multiple === null ? '—' : times(summary.multiple)}</dd>
              </div>
            </dl>
          </section>
        )
      })}
    </div>
  )
}

function segmentsFor(summary: GrowthModel['scenarios'][number]['summary']): BarRow['segments'] {
  if (summary.growth >= 0) {
    return [
      { kind: 'put-in', label: 'Put in', value: summary.contributed },
      { kind: 'growth', label: 'Growth', value: summary.growth },
    ]
  }
  return [
    { kind: 'put-in', label: 'What is left', value: summary.finalBalance },
    { kind: 'lost', label: 'Lost', value: -summary.growth },
  ]
}

/** How much of each balance is money put in, and how much is growth. */
export function Breakdown({ model }: { model: GrowthModel }) {
  const anyLoss = model.scenarios.some((s) => s.summary.growth < 0)
  const lead = model.scenarios[model.leader ?? 1]

  return (
    <section className="signature" aria-labelledby="signature-title">
      <div className="signature-story">
        <p className="eyebrow">Where it comes from</p>
        <h3 id="signature-title" className="signature-title">
          What you put in, <em>and what it earned.</em>
        </h3>
        <p className="signature-detail">
          {lead.summary.roi === null
            ? 'With nothing put in there is no return to measure.'
            : lead.summary.growth >= 0
              ? `${lead.name}: ${moneyWhole(lead.summary.contributed)} put in becomes ${moneyWhole(lead.summary.finalBalance)}, a ${pct(lead.summary.roi)} return on the money put in.`
              : `${lead.name}: ${moneyWhole(lead.summary.contributed)} put in ends at ${moneyWhole(lead.summary.finalBalance)}, a loss of ${pct(-lead.summary.roi)}.`}
        </p>
      </div>

      <SplitBars
        rows={model.scenarios.map(({ name, summary }) => ({ name, segments: segmentsFor(summary) }))}
        legend={[{ kind: 'put-in', label: 'Put in' }, { kind: 'growth', label: 'Growth' }, ...(anyLoss ? [{ kind: 'lost' as const, label: 'Lost' }] : [])]}
      />
    </section>
  )
}
