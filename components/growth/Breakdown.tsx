import { useEffect, useState, type CSSProperties } from 'react'
import type { GrowthModel } from '@/engine/growth'
import { CountedMoney } from '@/components/suite/CountedMoney'
import { moneyAxis, moneyWhole, pct, rateLabel, times } from '@/components/suite/format'
import { DURATION } from '@/components/suite/motion'
import { niceScale } from '@/components/suite/scale'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { usePrinting, useSeen } from '@/components/suite/use-motion'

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

function segmentsFor(summary: GrowthModel['scenarios'][number]['summary']) {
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

/**
 * The Atelier Signature comparison, applied to the question this calculator answers:
 * how much of each balance is money put in (quiet slate) and how much is growth
 * (the gold measured mark, reflection along its length). One shared zero-based scale.
 *
 * Motion: bars extend once when they come into view, with a single pass of light
 * across the gold; after that, widths ease to new values as the inputs change.
 */
export function Breakdown({ model }: { model: GrowthModel }) {
  const [ref, inView] = useSeen<HTMLElement>(0.3)
  const seen = usePrinting() || inView
  const [entering, setEntering] = useState(true)
  const scale = niceScale(model.maxBalance, 4)
  const anyLoss = model.scenarios.some((s) => s.summary.growth < 0)
  const lead = model.scenarios[model.leader ?? 1]

  useEffect(() => {
    if (!seen) return undefined
    const timer = setTimeout(() => setEntering(false), DURATION.lightStudy + 400)
    return () => clearTimeout(timer)
  }, [seen])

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

      <figure className={`bars${seen ? ' is-seen' : ''}${entering ? ' is-entering' : ''}`} ref={ref}>
        <figcaption className="bars-legend">
          <span>
            <i className="swatch put-in" aria-hidden="true" />
            Put in
          </span>
          <span>
            <i className="swatch growth" aria-hidden="true" />
            Growth
          </span>
          {anyLoss ? (
            <span>
              <i className="swatch lost" aria-hidden="true" />
              Lost
            </span>
          ) : null}
        </figcaption>

        {model.scenarios.map((scenario, row) => {
          const segments = segmentsFor(scenario.summary)
          const total = segments.reduce((sum, segment) => sum + segment.value, 0)
          return (
            <div className="bar-row" key={scenario.index} style={{ '--row': row } as CSSProperties}>
              <p className="bar-label">{scenario.name}</p>
              <div className="bar-track">
                {segments.map((segment, index) =>
                  segment.value <= 0 ? null : (
                    <span
                      key={segment.kind}
                      className={`bar-segment ${segment.kind}${index === 0 ? ' is-first' : ''}`}
                      style={{ width: `${seen ? (segment.value / scale.max) * 100 : 0}%` }}
                      tabIndex={0}
                      role="img"
                      aria-label={`${scenario.name}, ${segment.label.toLowerCase()}: ${moneyWhole(segment.value)}, ${pct(total > 0 ? segment.value / total : 0)} of the bar`}
                    >
                      <span className="bar-tip" aria-hidden="true">
                        <strong>{moneyWhole(segment.value)}</strong>
                        {segment.label} &middot; {pct(total > 0 ? segment.value / total : 0)}
                      </span>
                    </span>
                  ),
                )}
                <span className="bar-value">{moneyWhole(scenario.summary.finalBalance)}</span>
              </div>
            </div>
          )
        })}

        <div className="bar-axis" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <span key={tick} style={{ left: `${(tick / scale.max) * 100}%` }}>
              {moneyAxis(tick, scale.max)}
            </span>
          ))}
        </div>
      </figure>
    </section>
  )
}
