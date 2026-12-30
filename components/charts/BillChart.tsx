'use client'

import { memo, useMemo, useRef, useState } from 'react'
import { usd, usdShort, type YearRow } from '@/engine'
import { filledHousePath, houseHeight, housePath } from './house'
import { clamp, linear, roundUp, ticks } from './scale'
import { usePress } from './use-press'
import { useWidth } from './use-width'

const grey = (share: number) => `color-mix(in srgb, var(--ink) ${share}%, var(--sheet))`

/** What a monthly payment is made of, from the bottom of the stack up. The bottom three never end. */
export const PARTS = [
  { key: 'propertyTax', name: 'Property tax', fill: grey(42), of: (y: YearRow) => y.propertyTax },
  { key: 'homeInsurance', name: 'Home insurance', fill: grey(27), of: (y: YearRow) => y.homeInsurance },
  { key: 'hoa', name: 'HOA dues', fill: grey(14), of: (y: YearRow) => y.hoa },
  { key: 'interest', name: 'Interest', fill: grey(70), of: (y: YearRow) => y.interest },
  { key: 'principal', name: 'Paying off the loan', fill: 'var(--cash)', of: (y: YearRow) => y.principal + y.extra },
  { key: 'mortgageInsurance', name: 'Mortgage insurance', fill: 'var(--limit)', of: (y: YearRow) => y.mortgageInsurance },
] as const

interface Props {
  years: YearRow[]
  /** Share of the home owned on the day of closing. */
  owned: number
  year: number
  onYear: (year: number) => void
}

/** The payment in every year of the loan, with a house below it filling up as it becomes yours. */
export const BillChart = memo(function BillChart({ years, owned, year, onYear }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const width = useWidth(box, 860)
  const [focused, setFocused] = useState(false)

  const narrow = width < 560
  const n = years.length
  const house = narrow ? 22 : 38
  const m = { left: narrow ? 34 : 54, top: 20, bottom: houseHeight(house) + 74 }
  const plot = narrow ? 220 : 290
  const height = m.top + plot + m.bottom
  const base = m.top + plot
  const slot = (width - m.left) / n
  const gap = Math.max(1.5, slot * 0.16)
  const top = roundUp(Math.max(1, ...years.map((y) => y.total / 12)) * 1.02)
  const y = linear(0, top, base, m.top)
  const left = (i: number) => m.left + i * slot + gap / 2
  const middle = (i: number) => m.left + (i + 0.5) * slot

  const stacks = useMemo(() => {
    const paths = PARTS.map(() => '')
    years.forEach((row, i) => {
      let sum = 0
      PARTS.forEach(({ of }, k) => {
        const amount = of(row) / 12
        if (amount < 0.005) return
        const [from, to] = [y(sum), y(sum + amount)]
        sum += amount
        // A sliver of paper between the parts, unless the part is a sliver itself.
        const line = from - to > 4 && sum > amount ? 1.4 : 0
        paths[k] += `M${left(i).toFixed(1)} ${(from - line).toFixed(1)}V${to.toFixed(1)}h${(slot - gap).toFixed(1)}V${(from - line).toFixed(1)}Z`
      })
    })
    return paths
    // The scales follow from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [years, width, top])

  const every = n === 10 ? 2 : n === 15 ? 3 : 5
  const houseAt = (k: number) => (k === 0 ? m.left + house / 2 + 1 : Math.min(middle(k - 1), width - house / 2 - 1))
  const share = (k: number) => clamp(k === 0 ? owned : years[k - 1].equity / years[k - 1].homeValue, 0, 1)
  const yours = (k: number) => `${Math.round(share(k) * 100)}%`
  /** Whether two years are far enough apart for their houses and labels. */
  const apart = (a: number, b: number) => houseAt(b) - houseAt(a) >= Math.max(house + 4, (yours(a).length + yours(b).length) * (narrow ? 4 : 4.4) + 6)
  // Now, the last year, and those between with room.
  const stops = Array.from({ length: n / every - 1 }, (_, i) => (i + 1) * every)
    .reduce((kept, k) => (apart(kept[kept.length - 1], k) && apart(k, n) ? [...kept, k] : kept), [0])
    .concat(n)

  const pick = (e: { clientX: number }) => {
    const r = svg.current!.getBoundingClientRect()
    onYear(clamp(Math.floor((((e.clientX - r.left) / r.width) * width - m.left) / slot) + 1, 1, n))
  }
  const press = usePress(svg, { start: () => ({ follow: pick, undo: () => onYear(year) }), tap: pick, hover: pick })
  const at = years[year - 1]
  const row = houseHeight(house) + base + 26

  return (
    <div ref={box} className="relative select-none">
      <input
        type="range" className="sr-only" min={1} max={n} step={1} value={year} data-testid="bill-year"
        aria-label="Year of the loan" aria-valuetext={`Year ${year}: ${usd(at.total / 12)} a month, ${yours(year)} yours`}
        onChange={(e) => onYear(Number(e.target.value))} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      />
      <svg
        ref={svg} viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full overflow-visible" role="img" fontSize={narrow ? 12.5 : 13.5}
        aria-label={`Monthly cost by year. ${usd(years[0].total / 12)} in year 1 and ${usd(years[n - 1].total / 12)} in year ${n}. The table below has every year.`}
        style={{ touchAction: 'pan-y pinch-zoom', cursor: 'ew-resize' }} {...press}
      >
        {ticks(top, 4).map((v) => (
          <g key={v}>
            <line x1={m.left} x2={width} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
            <text x={m.left - 8} y={y(v) + 4.5} textAnchor="end" className="fill-soft tabular-nums">{narrow ? usdShort(v) : usd(v)}</text>
          </g>
        ))}
        {PARTS.map(({ key, fill }, k) => stacks[k] && <path key={key} d={stacks[k]} fill={fill} />)}
        <line x1={m.left} x2={width} y1={base} y2={base} stroke="var(--ink)" strokeWidth={1.2} />

        <g pointerEvents="none">
          <rect x={left(year - 1) - 2} y={y(at.total / 12) - 2} width={slot - gap + 4} height={base - y(at.total / 12) + 2} fill="none" stroke="var(--ink)" strokeWidth={2} />
          {focused && <circle cx={middle(year - 1)} cy={base} r={14} fill="none" stroke="var(--focus)" strokeWidth={3} />}
          <circle cx={middle(year - 1)} cy={base} r={8} fill="var(--pin)" stroke="var(--fold)" strokeWidth={2.6} data-testid="knob-year" />
        </g>

        {!narrow && <text x={m.left - 8} y={row + 18} textAnchor="end" className="fill-soft">Yours</text>}
        {!narrow && <text x={m.left - 8} y={row + 36} textAnchor="end" className="fill-soft">Year</text>}
        {stops.map((k) => (
          <g key={k} transform={`translate(${houseAt(k).toFixed(1)},${row.toFixed(1)})`}>
            <path d={filledHousePath(house, share(k))} fill="var(--cash)" />
            <path d={housePath(house)} fill="none" stroke="var(--ink)" strokeWidth={1.5} strokeLinejoin="round" />
            <text y={18} textAnchor="middle" className="fill-ink font-medium tabular-nums">{yours(k)}</text>
            <text y={36} textAnchor="middle" className="fill-soft tabular-nums">{k === 0 ? 'Now' : k}</text>
          </g>
        ))}
      </svg>
    </div>
  )
})
