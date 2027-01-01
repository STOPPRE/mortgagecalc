import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { resample, type GrowthModel } from '@/engine/growth'
import { money, moneyAxis, moneyWhole } from '@/components/suite/format'
import { DURATION, lerpChart, lerpNumber } from '@/components/suite/motion'
import { clamp, niceScale, yearTicks } from '@/components/suite/scale'
import { SeriesKey } from '@/components/suite/SeriesKey'
import { usePrinting, useSeen, useTween, useWidth } from '@/components/suite/use-motion'

const SAMPLES = 96
const MARGIN = { top: 18, right: 18, bottom: 34, left: 58 }

function linePath(values: number[], x: (i: number) => number, y: (value: number) => number) {
  let d = ''
  for (let i = 0; i < values.length; i += 1) d += `${i === 0 ? 'M' : 'L'}${x(i).toFixed(2)},${y(values[i]).toFixed(2)}`
  return d
}

/**
 * Balance over time for both scenarios.
 *
 * Atelier chart contract: the measured series (scenario 2) is gold with the Signature
 * reflection rotated along its height; the comparison (scenario 1) is quiet slate, dashed.
 * Zero baseline, exact values on inspection, and the schedule table as the data table.
 *
 * Motion: one finite reveal when the chart first comes into view, then every change in
 * the inputs tweens the lines and both axes to their new shape. Nothing loops.
 */
export function GrowthChart({ model }: { model: GrowthModel }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [plateRef, width] = useWidth<HTMLDivElement>(720)
  const [seenRef, seen] = useSeen<HTMLElement>(0.2)
  const [inspectedYear, setInspectedYear] = useState<number | null>(null)

  const [a, b] = model.scenarios
  const height = clamp(Math.round(width * 0.52), 250, 430)
  const plotWidth = Math.max(40, width - MARGIN.left - MARGIN.right)
  const plotHeight = height - MARGIN.top - MARGIN.bottom

  const scale = useMemo(() => niceScale(model.maxBalance, 4), [model.maxBalance])
  const target = useMemo(
    () => ({
      years: model.years,
      max: scale.max,
      a: resample(a.points, 'balance', SAMPLES),
      b: resample(b.points, 'balance', SAMPLES),
    }),
    [model.years, scale.max, a.points, b.points],
  )

  const shown = useTween(target, lerpChart<typeof target>, DURATION.icon)
  const printing = usePrinting()
  const revealTween = useTween(seen ? 1 : 0, lerpNumber, DURATION.reveal, 0)
  const reveal = printing ? 1 : revealTween

  const x = (i: number) => MARGIN.left + (i / (SAMPLES - 1)) * plotWidth
  const y = (value: number) => MARGIN.top + plotHeight * (1 - value / shown.max)
  const xOfYear = (year: number) => MARGIN.left + (year / shown.years) * plotWidth
  const baseline = MARGIN.top + plotHeight

  const lineA = linePath(shown.a, x, y)
  const lineB = linePath(shown.b, x, y)
  const areaB = `${lineB}L${x(SAMPLES - 1).toFixed(2)},${baseline}L${x(0).toFixed(2)},${baseline}Z`

  const xTicks = yearTicks(model.years, Math.max(2, Math.floor(plotWidth / 64)))
  const endOpacity = clamp((reveal - 0.82) / 0.18, 0, 1)

  // Inspection reads exact values from the model, not from the tweened drawing.
  const year = inspectedYear === null ? null : clamp(inspectedYear, 0, model.years)
  const at = year === null ? null : { month: year * 12, a: a.points[year * 12], b: b.points[year * 12] }
  const inspectX = year === null ? 0 : MARGIN.left + (year / model.years) * plotWidth
  const yExact = (value: number) => MARGIN.top + plotHeight * (1 - value / scale.max)
  const tipOnLeft = inspectX > width * 0.58
  // On a narrow chart a floating tooltip would cover the lines, so the caption and
  // legend become the readout instead. Their size does not change, so nothing shifts.
  const compact = width < 520
  const readout = compact && at !== null
  const yearLabel = year === 0 ? 'Now' : `Year ${year}`

  const yearFromPointer = (event: PointerEvent) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - bounds.left - MARGIN.left) / plotWidth
    return clamp(Math.round(ratio * model.years), 0, model.years)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const current = year ?? model.years
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      PageDown: current - 5,
      PageUp: current + 5,
      Home: 0,
      End: model.years,
    }
    if (event.key === 'Escape') {
      setInspectedYear(null)
    } else if (event.key in moves) {
      event.preventDefault()
      setInspectedYear(clamp(moves[event.key], 0, model.years))
    }
  }

  const valueText =
    at === null
      ? undefined
      : `Year ${year}: ${a.name} ${money(at.a.balance)}, ${b.name} ${money(at.b.balance)}`

  return (
    <figure className="plate" data-testid="growth-chart" ref={seenRef}>
      <figcaption className="plate-caption">
        {readout ? (
          <>
            <span className="plate-readout">{yearLabel}</span>
            <span>Difference {money(Math.abs(at.b.balance - at.a.balance))}</span>
          </>
        ) : (
          <>
            <span>Fig. 01 &mdash; Balance by year</span>
            <span>{model.real ? 'Today’s dollars' : 'Future dollars'}</span>
          </>
        )}
      </figcaption>

      <ul className={compact ? 'legend is-compact' : 'legend'} aria-label="Scenarios">
        {[a, b].map((scenario) => (
          <li key={scenario.index}>
            <SeriesKey series={scenario.index} />
            <span className="legend-name">{scenario.name}</span>
            <span className="legend-value">
              {readout ? money(scenario.points[at.month].balance) : moneyWhole(scenario.summary.finalBalance)}
            </span>
          </li>
        ))}
      </ul>

      <div className="chart" ref={plateRef} style={{ height }}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id={`${uid}-gold`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--vg-chart-1-shadow)" />
              <stop offset="0.55" stopColor="var(--vg-chart-1-light)" />
              <stop offset="1" stopColor="var(--vg-chart-1-body)" />
            </linearGradient>
            <clipPath id={`${uid}-reveal`}>
              <rect x={MARGIN.left - 8} y="0" width={(plotWidth + 16) * reveal} height={height} />
            </clipPath>
          </defs>

          <g className="chart-grid">
            {scale.ticks.map((tick) =>
              tick > shown.max * 1.001 ? null : (
                <g key={tick}>
                  <line
                    className={tick === 0 ? 'chart-baseline' : undefined}
                    x1={MARGIN.left}
                    x2={MARGIN.left + plotWidth}
                    y1={y(tick)}
                    y2={y(tick)}
                  />
                  <text x={MARGIN.left - 10} y={y(tick)} dy="0.32em" textAnchor="end">
                    {moneyAxis(tick, scale.max)}
                  </text>
                </g>
              ),
            )}
            {xTicks.map((tick) =>
              tick > shown.years + 0.01 ? null : (
                <text key={tick} x={xOfYear(tick)} y={baseline + 22} textAnchor="middle">
                  {tick === 0 ? 'Now' : tick === model.years ? `Yr ${tick}` : tick}
                </text>
              ),
            )}
          </g>

          <g clipPath={`url(#${uid}-reveal)`}>
            <path className="chart-area" d={areaB} fill={`url(#${uid}-gold)`} />
            <path className="chart-casing" d={lineA} />
            <path className="chart-line series-0" d={lineA} />
            <path className="chart-line series-1" d={lineB} />
          </g>

          <g style={{ opacity: endOpacity }}>
            <circle className="chart-dot series-0" cx={x(SAMPLES - 1)} cy={y(shown.a[SAMPLES - 1])} r="5" />
            <circle className="chart-dot series-1" cx={x(SAMPLES - 1)} cy={y(shown.b[SAMPLES - 1])} r="5" />
          </g>

          {at ? (
            <g className="chart-inspect">
              <line x1={inspectX} x2={inspectX} y1={MARGIN.top} y2={baseline} />
              <circle className="chart-dot series-0" cx={inspectX} cy={yExact(at.a.balance)} r="5" />
              <circle className="chart-dot series-1" cx={inspectX} cy={yExact(at.b.balance)} r="5" />
            </g>
          ) : null}
        </svg>

        <div
          className="chart-hit"
          role="slider"
          tabIndex={0}
          aria-label="Inspect balances by year. Use the arrow keys."
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={model.years}
          aria-valuenow={year ?? model.years}
          aria-valuetext={valueText ?? `Year ${model.years}`}
          onPointerMove={(event) => setInspectedYear(yearFromPointer(event))}
          onPointerDown={(event) => setInspectedYear(yearFromPointer(event))}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') setInspectedYear(null)
          }}
          onFocus={() => setInspectedYear((current) => current ?? model.years)}
          onBlur={() => setInspectedYear(null)}
          onKeyDown={onKeyDown}
        />

        {at && !compact ? (
          <div
            className={`tooltip${tipOnLeft ? ' is-left' : ''}`}
            style={tipOnLeft ? { right: width - inspectX + 14 } : { left: inspectX + 14 }}
            role="presentation"
          >
            <p className="tooltip-title">{yearLabel}</p>
            {[b, a].map((scenario) => (
              <p className="tooltip-row" key={scenario.index}>
                <SeriesKey series={scenario.index} />
                <strong>{money(scenario.points[at.month].balance)}</strong>
                <span>{scenario.name}</span>
              </p>
            ))}
            <p className="tooltip-foot">
              <span>Difference</span>
              <strong>{money(Math.abs(at.b.balance - at.a.balance))}</strong>
            </p>
          </div>
        ) : null}
      </div>
    </figure>
  )
}
