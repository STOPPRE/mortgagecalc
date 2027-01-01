'use client'

import { memo, useId, useMemo, useRef } from 'react'
import { percent, usd, usdShort, type HistoryPoint } from '@/engine'
import { monthName } from '../calculator/words'
import { Readout } from './Readout'
import { besideLine, clamp, linear, polyline, ticks, ticksIn } from './scale'
import { useReading } from './use-pointed'
import { useWidth } from './use-width'

interface Props {
  /** One point a month, then today's as the last. */
  points: HistoryPoint[]
  best: number
  worst: number
}

/**
 * The price at every month's rate, drawn against today's price the way a road is drawn against its grade:
 * solid where the land is above the line, hatched where it is below.
 */
export const HistoryChart = memo(function HistoryChart({ points, best, worst }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  const width = useWidth(box, 1100)

  const narrow = width < 560
  const last = points.length - 1
  const today = points[last].price
  const [low, high] = [points[worst].price, points[best].price]
  const plot = narrow ? 210 : 260
  // The axis starts a round step below the worst month, not at zero: the story is the distance from today.
  // Under that month there has to be room for its label.
  const under = 46
  const step = ticks(Math.max(high - low, high * 0.1, 1), 4)[0]
  let floor = Math.floor(low / step) * step
  while (floor > 0 && low - floor < ((high * 1.02 - floor) * (under + 4)) / plot) floor -= step
  const top = Math.max(high * 1.02, floor + step)
  const levels = ticksIn(floor, top, narrow ? 3 : 5)

  const m = { left: narrow ? 10 + 7 * Math.max(...levels.map((v) => usdShort(v).length)) : 54, right: narrow ? 4 : 8, top: 44, bottom: 30 }
  const height = m.top + plot + m.bottom
  const base = m.top + plot
  const x = linear(0, last, m.left, width - m.right)
  const y = linear(floor, top, base, m.top)

  const { drawn, line, area } = useMemo(() => {
    const drawn = points.map((p, i): [number, number] => [x(i), y(p.price)])
    return { drawn, line: polyline(drawn), area: `${polyline([[x(0), y(today)], ...drawn, [x(last), y(today)]])}Z` }
    // The scales follow from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, width])

  const { over, handlers } = useReading(box, (e) => {
    const r = box.current!.getBoundingClientRect()
    return clamp(Math.round(linear(m.left, width - m.right, 0, last)(((e.clientX - r.left) / r.width) * width)), 0, last)
  })
  const years = points.flatMap((p, i) => (p.month.endsWith('-01') && Number(p.month.slice(0, 4)) % (narrow ? 10 : 5) === 0 ? [{ i, year: p.month.slice(0, 4) }] : []))
  const flat = high - low < today * 0.01
  const mark = (i: number, above: boolean) => {
    const p = points[i]
    const cx = clamp(x(i), m.left + 62, width - m.right - 62)
    return (
      <g>
        <circle cx={x(i)} cy={y(p.price)} r={5} fill="var(--pin)" stroke="var(--ink)" strokeWidth={2.2} />
        <g textAnchor="middle" paintOrder="stroke" stroke="var(--sheet)" strokeWidth={5} strokeLinejoin="round">
          <text x={cx} y={y(p.price) + (above ? -29 : 25)} className="fill-ink font-medium tabular-nums" fontSize={15}>{usd(p.price)}</text>
          <text x={cx} y={y(p.price) + (above ? -13 : 41)} className="fill-soft tabular-nums">{monthName(p.month).replace(/^(\w{3})\w*/, '$1')}, {percent(p.rate, 1)}</text>
        </g>
      </g>
    )
  }

  const fits = y(low) + under <= base
  const [lowAt, highAt] = [worst, best].map((i) => clamp(x(i), m.left + 62, width - m.right - 62))
  const labels = [
    { x0: lowAt - 62, x1: lowAt + 62, y0: y(low) + (fits ? 10 : -44), y1: y(low) + (fits ? under : -8) },
    { x0: highAt - 62, x1: highAt + 62, y0: y(high) - 44, y1: y(high) - 8 },
  ]
  const fit = (label: string, curve = drawn) => {
    const spot = besideLine(curve, y(today), { width: label.length * 8.6, height: 14 }, labels)
    return spot && { ...spot, label }
  }
  // Clear of the curve, with the price if there is room for it. Over the curve only as a last resort, and never over another label.
  const spot = fit(`Today ${usd(today)}`) ?? fit('Today') ?? fit('Today', drawn.map(([x]) => [x, y(today)])) ?? { x: m.left, above: true, label: 'Today' }

  return (
    <div ref={box} className="relative select-none" style={{ touchAction: 'pan-y pinch-zoom' }} {...handlers}>
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full overflow-visible" role="img" fontSize={narrow ? 12.5 : 13.5}
        aria-label={`Highest price at each month's mortgage rate since ${points[0].month.slice(0, 4)}. Best: ${usd(high)} in ${monthName(points[best].month)}. Worst: ${usd(low)} in ${monthName(points[worst].month)}. Today: ${usd(today)}.`}>
        <defs>
          <pattern id={`${id}h`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="var(--line)" strokeWidth="2.4" /></pattern>
          <clipPath id={`${id}a`}><rect x={0} y={0} width={width} height={Math.max(0, y(today))} /></clipPath>
          <clipPath id={`${id}b`}><rect x={0} y={y(today)} width={width} height={Math.max(0, height - y(today))} /></clipPath>
        </defs>
        {levels.map((v) => (
          <g key={v}>
            <line x1={m.left} x2={width - m.right} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={m.left - 8} y={y(v) + 4.5} textAnchor="end" className="fill-soft tabular-nums">{usdShort(v)}</text>
          </g>
        ))}
        <path d={area} fill="color-mix(in srgb, var(--ink) 20%, var(--sheet))" clipPath={`url(#${id}a)`} />
        <path d={area} fill={`url(#${id}h)`} clipPath={`url(#${id}b)`} />
        <line x1={m.left} x2={width - m.right} y1={y(today)} y2={y(today)} stroke="var(--ink)" strokeWidth={1.4} />
        <path d={line} fill="none" stroke="var(--ink)" strokeWidth={2.2} strokeLinejoin="round" />
        {years.map(({ i, year }) => (
          <g key={year}>
            <line x1={x(i)} x2={x(i)} y1={base} y2={base + 5} stroke="var(--line)" />
            <text x={x(i)} y={base + 21} textAnchor="middle" className="fill-soft tabular-nums">{year}</text>
          </g>
        ))}
        <line x1={m.left} x2={width - m.right} y1={base} y2={base} stroke="var(--line)" />
        {!flat && mark(best, true)}
        {!flat && mark(worst, !fits)}
        <text x={spot.x} y={y(today) + (spot.above ? -9 : 20)} className="fill-ink font-medium tabular-nums" fontSize={15} paintOrder="stroke" stroke="var(--sheet)" strokeWidth={5} strokeLinejoin="round">{spot.label}</text>
        <circle cx={x(last)} cy={y(today)} r={6} fill="var(--ink)" stroke="var(--sheet)" strokeWidth={2} />
        {over !== null && (
          <g pointerEvents="none">
            <line x1={x(over)} x2={x(over)} y1={m.top - 10} y2={base} stroke="var(--ink)" strokeWidth={1} strokeDasharray="2 4" />
            <circle cx={x(over)} cy={y(points[over].price)} r={5} fill="var(--sheet)" stroke="var(--ink)" strokeWidth={2.4} />
          </g>
        )}
      </svg>
      {over !== null && (
        <Readout left={(x(over) / width) * 100} top={(y(points[over].price) / height) * 100} flip={x(over) > width * 0.6} below={points[over].price > (floor + top) / 2}>
          <strong className="block text-base font-semibold tabular-nums">{usd(points[over].price)}</strong>
          <span className="block text-soft">{over === last ? 'Today' : monthName(points[over].month)}, at {percent(points[over].rate)}</span>
          {over !== last && Math.abs(points[over].price - today) >= 1 && (
            <span className="block text-soft">{usd(Math.abs(points[over].price - today))} {points[over].price > today ? 'more' : 'less'} than today</span>
          )}
        </Readout>
      )}
    </div>
  )
})
