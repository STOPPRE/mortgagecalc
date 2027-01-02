import { useEffect, useState, type CSSProperties } from 'react'
import { moneyAxis, moneyWhole, pct } from './format'
import { DURATION } from './motion'
import { niceScale } from './scale'
import { usePrinting, useSeen } from './use-motion'

/** `put-in` is quiet slate, `growth` the measured mark in the accent, `lost` a hatched outline. */
type Kind = 'put-in' | 'growth' | 'lost'
export interface BarRow { name: string; segments: { kind: Kind; label: string; value: number }[] }

/** A balance as the money put in and what that earned, or what is left of it and what was lost. */
export const putInAndGrowth = ({ contributed, finalBalance, growth }: { contributed: number; finalBalance: number; growth: number }): BarRow['segments'] => (growth >= 0
  ? [{ kind: 'put-in', label: 'Put in', value: contributed }, { kind: 'growth', label: 'Growth', value: growth }]
  : [{ kind: 'put-in', label: 'What is left', value: finalBalance }, { kind: 'lost', label: 'Lost', value: -growth }])
export const putInLegend = (anyLoss: boolean): { kind: Kind; label: string }[] =>
  [{ kind: 'put-in', label: 'Put in' }, { kind: 'growth', label: 'Growth' }, ...(anyLoss ? [{ kind: 'lost' as const, label: 'Lost' }] : [])]

/**
 * The Atelier Signature comparison: bars split into parts on one shared zero-based scale.
 *
 * Motion: bars extend once when they come into view, with a single pass of light
 * across the accent; after that, widths ease to new values as the inputs change.
 */
export function SplitBars({ rows, legend }: { rows: BarRow[]; legend: { kind: Kind; label: string }[] }) {
  const [ref, inView] = useSeen<HTMLElement>(0.3)
  const seen = usePrinting() || inView
  const [entering, setEntering] = useState(true)
  const scale = niceScale(Math.max(...rows.map((row) => row.segments.reduce((sum, s) => sum + s.value, 0))), 4)

  useEffect(() => {
    if (!seen) return undefined
    const timer = setTimeout(() => setEntering(false), DURATION.lightStudy + 400)
    return () => clearTimeout(timer)
  }, [seen])

  return (
  <figure className={`bars${seen ? ' is-seen' : ''}${entering ? ' is-entering' : ''}`} ref={ref}>
    <figcaption className="bars-legend">
      {legend.map(({ kind, label }) => <span key={kind}><i className={`swatch ${kind}`} aria-hidden="true" />{label}</span>)}
    </figcaption>

    {rows.map(({ name, segments }, row) => {
      const total = segments.reduce((sum, segment) => sum + segment.value, 0)
      return (
        <div className="bar-row" key={row} style={{ '--row': row } as CSSProperties}>
          <p className="bar-label">{name}</p>
          <div className="bar-track">
            {segments.map((segment, index) =>
              segment.value <= 0 ? null : (
                <span
                  key={segment.kind}
                  className={`bar-segment ${segment.kind}${index === 0 ? ' is-first' : ''}`}
                  style={{ width: `${seen ? (segment.value / scale.max) * 100 : 0}%` }}
                  tabIndex={0}
                  role="img"
                  aria-label={`${name}, ${segment.label.toLowerCase()}: ${moneyWhole(segment.value)}, ${pct(total > 0 ? segment.value / total : 0)} of the bar`}
                >
                  <span className="bar-tip" aria-hidden="true">
                    <strong>{moneyWhole(segment.value)}</strong>
                    {segment.label} &middot; {pct(total > 0 ? segment.value / total : 0)}
                  </span>
                </span>
              ),
            )}
            <span className="bar-value">{moneyWhole(total)}</span>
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
  )
}
