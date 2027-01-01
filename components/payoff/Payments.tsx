import { useMemo } from 'react'
import { payoffRows, type PayoffModel } from '@/engine/payoff'
import { moneyAxis, moneyWhole } from '@/components/suite/format'
import { clamp, niceScale } from '@/components/suite/scale'
import { useWidth } from '@/components/suite/use-motion'

const MARGIN = { top: 14, right: 18, bottom: 34, left: 58 }

/** How each year's payments split into interest and the loan itself. The schedule has the same numbers as a table. */
export function Payments({ model }: { model: PayoffModel }) {
  const { points, months } = model.plan
  const [ref, width] = useWidth<HTMLDivElement>(720)
  const step = months <= 36 ? 'month' : 'year'
  const rows = useMemo(() => payoffRows(points, step).filter((row) => row.period > 0), [points, step])
  const scale = niceScale(Math.max(...rows.map((row) => row.interest + row.principal)), 3)
  const height = clamp(Math.round(width * 0.4), 210, 320)
  const plot = { width: Math.max(40, width - MARGIN.left - MARGIN.right), height: height - MARGIN.top - MARGIN.bottom }
  const base = MARGIN.top + plot.height
  const tall = (value: number) => (value / scale.max) * plot.height
  const slot = plot.width / rows.length
  const bar = Math.min(slot * 0.78, 48)
  // Every label needs about 30 pixels.
  const every = [1, 2, 5, 10, 20, 50].find((n) => n * slot >= 30) ?? 100
  const [first, middle] = [points[1], points[Math.ceil(months / 2)]]

  return (
    <section className="payments" aria-labelledby="payments-title" data-testid="payments">
      <p className="eyebrow">Inside each payment</p>
      <h3 id="payments-title" className="signature-title">
        Of your first {moneyWhole(first.interest + first.principal)}, <em>{first.interest < 0.5 ? 'all of it pays off the loan.' : `${moneyWhole(first.interest)} is interest.`}</em>
      </h3>
      <p className="finding-detail">
        {first.interest < 0.5 ? 'So does every later payment, because the loan costs no interest.'
          : months === 1 ? 'The rest pays off the loan.'
            : `Interest is charged on what is still owed, so its share shrinks with every payment. Halfway through it is ${moneyWhole(middle.interest)}.`}
      </p>
      <figure className="plate">
        <figcaption className="plate-caption"><span>Fig. 02 &mdash; Paid each {step}</span></figcaption>
        <p className="legend bars-legend">
          <span><i className="swatch put-in" aria-hidden="true" />The loan</span>
          <span><i className="swatch growth" aria-hidden="true" />Interest</span>
        </p>
        <div className="chart" ref={ref} style={{ height }}>
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
            <g className="chart-grid">
              {scale.ticks.map((tick) => (
                <g key={tick}>
                  <line className={tick === 0 ? 'chart-baseline' : undefined} x1={MARGIN.left} x2={MARGIN.left + plot.width} y1={base - tall(tick)} y2={base - tall(tick)} />
                  <text x={MARGIN.left - 10} y={base - tall(tick)} dy="0.32em" textAnchor="end">{moneyAxis(tick, scale.max)}</text>
                </g>
              ))}
              {rows.map(({ period }) => (period === 1 || period % every === 0) && (period !== 1 || every === 1 || slot * (every - 1) >= 30) && (
                <text key={period} x={MARGIN.left + slot * (period - 0.5)} y={base + 22} textAnchor="middle">{period}</text>
              ))}
            </g>
            {rows.map(({ period, interest, principal }) => {
              const x = MARGIN.left + slot * (period - 0.5) - bar / 2
              return (
                <g key={period}>
                  <rect className="payment-loan" x={x} width={bar} y={base - tall(principal)} height={tall(principal)} />
                  <rect className="payment-interest" x={x} width={bar} y={base - tall(principal + interest)} height={tall(interest)} />
                </g>
              )
            })}
          </svg>
        </div>
      </figure>
    </section>
  )
}
