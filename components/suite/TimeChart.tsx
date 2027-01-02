import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { resample } from '@/engine/growth'
import { money, moneyAxis } from './format'
import { DURATION, lerpChart, lerpNumber } from './motion'
import { clamp, niceScale, yearTicks } from './scale'
import { SeriesKey } from './SeriesKey'
import { usePrinting, useSeen, useTween, useWidth } from './use-motion'

const SAMPLES = 96
const MARGIN = { top: 18, right: 18, bottom: 34, left: 58 }

function linePath(values: number[], x: (i: number) => number, y: (value: number) => number) {
  let d = ''
  for (let i = 0; i < values.length; i += 1) d += `${i === 0 ? 'M' : 'L'}${x(i).toFixed(2)},${y(values[i]).toFixed(2)}`
  return d
}

export interface TimeLine {
  name: string
  /** One value per month, today first. A line may end before the chart does. */
  points: { balance: number }[]
  /** Beside its name while nothing is being read. */
  value: string
}

/**
 * Balances over time: one line, or two to compare.
 *
 * Atelier chart contract: the measured series (the last line) has the accent with the Signature
 * reflection rotated along its height; the comparison (the first of two) is quiet slate, dashed.
 * Zero baseline, exact values on inspection, and the schedule table as the data table.
 *
 * Motion: one finite reveal when the chart first comes into view, then every change in
 * the inputs tweens the lines and both axes to their new shape. Nothing loops.
 */
export function TimeChart({ lines, years, maxBalance, title, basis, label, age, testId }: {
  lines: TimeLine[]
  /** Whole years across. */
  years: number
  maxBalance: number
  title: string
  basis: string
  /** What the keyboard reads through, for screen readers. */
  label: string
  /** Someone's age at the left edge. Then the years are ages. */
  age?: number
  testId: string
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [plateRef, width] = useWidth<HTMLDivElement>(720)
  const [seenRef, seen] = useSeen<HTMLElement>(0.2)
  const [inspected, setInspected] = useState<number | null>(null)

  const b = lines[lines.length - 1]
  const a = lines.length > 1 ? lines[0] : null
  // The first line is still there when it is alone, lying under the other, so that it can move out from there.
  const [first, last] = [(a ?? b).points, b.points]
  const height = clamp(Math.round(width * 0.52), 250, 430)
  const plotWidth = Math.max(40, width - MARGIN.left - MARGIN.right)
  const plotHeight = height - MARGIN.top - MARGIN.bottom

  const scale = useMemo(() => niceScale(maxBalance, 4), [maxBalance])
  const target = useMemo(
    () => ({
      years,
      max: scale.max,
      endA: (first.length - 1) / 12,
      endB: (last.length - 1) / 12,
      a: resample(first, 'balance', SAMPLES),
      b: resample(last, 'balance', SAMPLES),
    }),
    [years, scale.max, first, last],
  )

  const shown = useTween(target, lerpChart<typeof target>, DURATION.icon)
  const printing = usePrinting()
  const revealTween = useTween(seen ? 1 : 0, lerpNumber, DURATION.reveal, 0)
  const reveal = printing ? 1 : revealTween

  const y = (value: number) => MARGIN.top + plotHeight * (1 - value / shown.max)
  const xOfYear = (year: number) => MARGIN.left + (year / shown.years) * plotWidth
  const xOn = (end: number) => (i: number) => xOfYear((i / (SAMPLES - 1)) * end)
  const [xA, xB] = [xOn(shown.endA), xOn(shown.endB)]
  const baseline = MARGIN.top + plotHeight

  const lineA = linePath(shown.a, xA, y)
  const lineB = linePath(shown.b, xB, y)
  const areaB = `${lineB}L${xB(SAMPLES - 1).toFixed(2)},${baseline}L${xB(0).toFixed(2)},${baseline}Z`

  const xTicks = yearTicks(years, Math.max(2, Math.floor(plotWidth / 64)))
  const endOpacity = clamp((reveal - 0.82) / 0.18, 0, 1)

  // Inspection reads exact values from the model, not from the tweened drawing.
  // A short loan is read month by month.
  const step = years <= 3 && age === undefined ? 1 : 12
  const end = (years * 12) / step
  const place = inspected === null ? null : clamp(inspected, 0, end)
  const month = (place ?? end) * step
  const balanceAt = (line: TimeLine) => line.points[Math.min(month, line.points.length - 1)].balance
  const at = place === null ? null : { a: a && balanceAt(a), b: balanceAt(b) }
  const inspectX = MARGIN.left + (month / 12 / years) * plotWidth
  const yExact = (value: number) => MARGIN.top + plotHeight * (1 - value / scale.max)
  const tipOnLeft = inspectX > width * 0.58
  // On a narrow chart a floating tooltip would cover the lines, so the caption and
  // legend become the readout instead. Their size does not change, so nothing shifts.
  const compact = width < 520
  const readout = compact && at !== null
  const name = (n: number) => (age !== undefined ? `Age ${age + n}` : `${step === 1 ? 'Month' : 'Year'} ${n}`)
  const placeLabel = place === null ? '' : place === 0 && age === undefined ? 'Now' : name(place)
  const difference = at && at.a !== null ? money(Math.abs(at.b - at.a)) : null

  const placeFromPointer = (event: PointerEvent) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return clamp(Math.round(((event.clientX - bounds.left - MARGIN.left) / plotWidth) * end), 0, end)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const current = place ?? end
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      PageDown: current - 5,
      PageUp: current + 5,
      Home: 0,
      End: end,
    }
    if (event.key === 'Escape') {
      setInspected(null)
    } else if (event.key in moves) {
      event.preventDefault()
      setInspected(clamp(moves[event.key], 0, end))
    }
  }

  const valueText = place === null ? name(end) : `${name(place)}: ${lines.map((line) => `${line.name} ${money(balanceAt(line))}`).join(', ')}`
  const seriesOf = (line: TimeLine) => (line === b ? 1 : 0)

  return (
    <figure className="plate" data-testid={testId} ref={seenRef}>
      <figcaption className="plate-caption">
        {readout ? (
          <>
            <span className="plate-readout">{placeLabel}</span>
            {difference && <span>Difference {difference}</span>}
          </>
        ) : (
          <>
            <span>{title}</span>
            <span>{basis}</span>
          </>
        )}
      </figcaption>

      <ul className={compact ? 'legend is-compact' : 'legend'} aria-label="Lines">
        {lines.map((line) => (
          <li key={seriesOf(line)}>
            <SeriesKey series={seriesOf(line)} />
            <span className="legend-name">{line.name}</span>
            <span className="legend-value">{readout ? money(balanceAt(line)) : line.value}</span>
          </li>
        ))}
      </ul>

      <div className="chart" ref={plateRef} style={{ height }}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id={`${uid}-gold`} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="var(--accent-shadow)" />
              <stop offset="0.55" stopColor="var(--accent-light)" />
              <stop offset="1" stopColor="var(--accent-body)" />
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
                  {age !== undefined ? (tick === 0 ? `Age ${age}` : age + tick) : tick === 0 ? 'Now' : tick === years ? `Yr ${tick}` : tick}
                </text>
              ),
            )}
          </g>

          <g clipPath={`url(#${uid}-reveal)`}>
            <path className="chart-area" d={areaB} fill={`url(#${uid}-gold)`} />
            {a && <path className="chart-casing" d={lineA} />}
            {a && <path className="chart-line series-0" d={lineA} />}
            <path className="chart-line series-1" d={lineB} />
          </g>

          <g style={{ opacity: endOpacity }}>
            {a && <circle className="chart-dot series-0" cx={xA(SAMPLES - 1)} cy={y(shown.a[SAMPLES - 1])} r="5" />}
            <circle className="chart-dot series-1" cx={xB(SAMPLES - 1)} cy={y(shown.b[SAMPLES - 1])} r="5" />
          </g>

          {at ? (
            <g className="chart-inspect">
              <line x1={inspectX} x2={inspectX} y1={MARGIN.top} y2={baseline} />
              {at.a !== null && <circle className="chart-dot series-0" cx={inspectX} cy={yExact(at.a)} r="5" />}
              <circle className="chart-dot series-1" cx={inspectX} cy={yExact(at.b)} r="5" />
            </g>
          ) : null}
        </svg>

        <div
          className="chart-hit"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={end}
          aria-valuenow={place ?? end}
          aria-valuetext={valueText}
          onPointerMove={(event) => setInspected(placeFromPointer(event))}
          onPointerDown={(event) => setInspected(placeFromPointer(event))}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') setInspected(null)
          }}
          onFocus={() => setInspected((current) => current ?? end)}
          onBlur={() => setInspected(null)}
          onKeyDown={onKeyDown}
        />

        {at && !compact ? (
          <div
            className={`tooltip${tipOnLeft ? ' is-left' : ''}`}
            style={tipOnLeft ? { right: width - inspectX + 14 } : { left: inspectX + 14 }}
            role="presentation"
          >
            <p className="tooltip-title">{placeLabel}</p>
            {[...lines].reverse().map((line) => (
              <p className="tooltip-row" key={seriesOf(line)}>
                <SeriesKey series={seriesOf(line)} />
                <strong>{money(balanceAt(line))}</strong>
                <span>{line.name}</span>
              </p>
            ))}
            {difference && (
              <p className="tooltip-foot">
                <span>Difference</span>
                <strong>{difference}</strong>
              </p>
            )}
          </div>
        ) : null}
      </div>
    </figure>
  )
}
