'use client'

import { memo, useId, useMemo, useRef } from 'react'
import { placeName, shareWithin, usd, usdShort, valueAtShare, type Area } from '@/engine'
import { streetOf, type House } from './night-lights'
import { Readout } from './Readout'
import { linear, ticks } from './scale'
import { useReading } from './use-pointed'
import { useWidth } from './use-width'

/** Every home in the county as one street, cheapest first. The lights are on in the ones within reach. */
export const Street = memo(function Street({ area, price }: { area: Area; price: number }) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box, 1100)
  const id = useId()
  const narrow = width < 620
  const n = narrow ? 50 : 100
  const m = { left: narrow ? 0 : 52, right: 0, top: 30, bottom: 42 }
  const plot = narrow ? 220 : 300
  const height = m.top + plot + m.bottom
  const { houses, top, floor } = useMemo(() => streetOf(area, price, n, plot), [area, price, n, plot])

  const base = m.top + plot
  const y = linear(0, top, base, m.top)
  const limit = Math.min(price, top)
  const slot = (width - m.left - m.right) / n
  const gap = Math.max(1.2, slot * 0.2)
  const w = slot - gap
  const left = (i: number) => m.left + i * slot + gap / 2
  const roof = Math.min(7, w * 0.7)
  const storey = base - y(floor)
  // From the data, not from counting lit houses, so a phone with fewer houses says the same.
  const reach = price > 0 ? Math.round(shareWithin(area.values, price, area.valueIndex) * 100) : 0

  // The name of the line stands on it. Where homes just past the limit would be behind the name, it goes up a pole, over their roofs.
  const name = `Your limit ${usd(price)}${price > top ? ', above them all' : ''}`
  const behind = houses.slice(0, Math.ceil((name.length * 7.4 + 12) / slot))
  const nameAt = Math.min(y(limit) - 8, base - Math.max(...behind.map((h) => h.tall)) * plot - 7)
  const raised = nameAt < y(limit) - 10

  const shape = (i: number) => {
    const { tall, cut } = houses[i]
    const x = left(i)
    const up = Math.max(1, tall * plot)
    // A small home is all roof. One past the top has none, and fades out.
    const eaves = base - Math.max(0, up - roof)
    return cut
      ? `M${x.toFixed(1)} ${base}V${m.top}h${w.toFixed(1)}V${base}Z`
      : `M${x.toFixed(1)} ${base}V${eaves.toFixed(1)}L${(x + w / 2).toFixed(1)} ${(base - up).toFixed(1)}L${(x + w).toFixed(1)} ${eaves.toFixed(1)}V${base}Z`
  }
  const windows = (i: number) => {
    const { tall, cut } = houses[i]
    const floors = Math.floor((tall * plot - (cut ? 0 : roof * 0.7)) / storey)
    const across = w >= 8 ? 2 : 1
    const size = across === 2 ? (w - 4.2) / 2 : Math.max(1.6, w - 3.2)
    const high = Math.min(storey * 0.5, 5)
    let d = ''
    for (let f = 0; f < floors; f++) {
      const top = base - f * storey - storey / 2 - high / 2
      for (let k = 0; k < across; k++) d += `M${(left(i) + (across === 2 ? 1.4 + k * (size + 1.4) : (w - size) / 2)).toFixed(1)} ${top.toFixed(1)}h${size.toFixed(1)}v${high.toFixed(1)}h-${size.toFixed(1)}Z`
    }
    return d
  }
  const drawn = useMemo(() => {
    const join = (wanted: (h: House) => boolean, of: (i: number) => string) => houses.map((h, i) => (wanted(h) ? of(i) : '')).join('')
    const [on, off, past] = [(h: House) => h.on, (h: House) => !h.on && !h.cut, (h: House) => h.cut]
    return {
      on: join(on, shape), off: join(off, shape), past: join(past, shape),
      windowsOn: join(on, windows), windowsOff: join(off, windows), windowsPast: join(past, windows),
    }
    // Everything else the shapes use follows from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [houses, width, floor])

  const where = area.county ? `${area.county}, ${area.state}` : placeName(area)
  const each = 100 / n
  const { over, handlers } = useReading(box, (e) => {
    const r = box.current!.getBoundingClientRect()
    const i = Math.floor((((e.clientX - r.left) / r.width) * width - m.left) / slot)
    return i >= 0 && i < n ? i : null
  })
  const at = over === null ? null : houses[over]
  return (
    <figure data-testid="street">
      <figcaption>
        <h2 className="text-2xl font-medium" data-testid="street-title">
          {reach === 0 ? 'None' : reach === 100 ? 'All' : reach} of every 100 homes in {where} {reach === 1 ? 'is' : 'are'} within reach
        </h2>
        <p className="mt-1.5 max-w-[70ch] leading-relaxed text-soft">
          Each house stands for {each === 1 ? 'one' : 'two'} of every 100 owner-occupied homes, cheapest on the left. One floor is {usd(floor)}. The lights are on in the ones you could buy.
        </p>
      </figcaption>
      <div ref={box} className="relative mt-4 select-none" style={{ touchAction: 'pan-y pinch-zoom' }} {...handlers}>
        <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" fontSize={narrow ? 12.5 : 13.5} role="img" aria-label={`${reach} of every 100 homes in ${where} are worth ${usd(price)} or less.`}>
          {ticks(top, 4).filter((v) => v < top * 0.99).map((v) => (
            <g key={v}>
              <line x1={m.left} x2={width} y1={y(v)} y2={y(v)} stroke="var(--rule)" />
              {/* On a phone the numbers sit in the sky, so only where there is some and the limit isn't in the way. */}
              {!narrow && <text x={m.left - 8} y={y(v) + 4.5} textAnchor="end" className="fill-soft tabular-nums">{usdShort(v)}</text>}
              {narrow && nameAt - y(v) > 26 && <text x={0} y={y(v) - 5} className="fill-soft tabular-nums">{usdShort(v)}</text>}
            </g>
          ))}
          <defs>
            <linearGradient id={`${id}f`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={m.top} y2={m.top + plot * 0.3}>
              <stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#fff" />
            </linearGradient>
            <mask id={`${id}m`} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}><rect width={width} height={height} fill={`url(#${id}f)`} /></mask>
          </defs>
          <path d={drawn.off} fill="var(--board)" stroke="var(--unlit)" strokeWidth={1} strokeLinejoin="round" />
          <path d={drawn.windowsOff} fill="var(--unlit)" opacity={0.26} />
          <g mask={`url(#${id}m)`}>
            <path d={drawn.past} fill="var(--board)" stroke="var(--unlit)" strokeWidth={1} strokeLinejoin="round" />
            <path d={drawn.windowsPast} fill="var(--unlit)" opacity={0.26} />
          </g>
          <path d={drawn.on} fill="var(--lamp)" stroke="var(--lit)" strokeWidth={1} strokeLinejoin="round" />
          <path d={drawn.windowsOn} fill="var(--lit)" />
          {over !== null && <path d={shape(over)} fill="none" stroke="var(--ink)" strokeWidth={2.2} strokeLinejoin="round" />}
          <line x1={m.left} x2={width} y1={base} y2={base} stroke="var(--ink)" strokeWidth={1.2} />
          <line x1={m.left} x2={width} y1={y(limit)} y2={y(limit)} stroke="var(--ink)" strokeWidth={1.6} />
          {raised && <line x1={m.left + 0.8} x2={m.left + 0.8} y1={y(limit)} y2={nameAt - 12} stroke="var(--ink)" strokeWidth={1.6} />}
          <text x={m.left + (raised ? 8 : 4)} y={nameAt} className="fill-ink tabular-nums" fontSize={15} paintOrder="stroke" stroke="var(--sheet)" strokeWidth={5} strokeLinejoin="round">{name}</text>
          {[0.1, 0.5, 0.9].map((share) => {
            const [at, anchor] = !narrow || share === 0.5 ? [m.left + share * n * slot, 'middle' as const] : share < 0.5 ? [0, 'start' as const] : [width, 'end' as const]
            return (
              <text key={share} x={at} y={base + 19} textAnchor={anchor} className="fill-soft tabular-nums">
                {usdShort(valueAtShare(area.values, share, area.valueIndex))}
                <tspan x={at} dy={16}>{share === 0.5 ? 'half cost less' : share < 0.5 ? '1 in 10 costs less' : '1 in 10 costs more'}</tspan>
              </text>
            )
          })}
        </svg>
        {at && over !== null && (
          <Readout left={((left(over) + w / 2) / width) * 100} top={((base - at.tall * plot) / height) * 100} flip={over > n * 0.6} below={at.tall > 0.55}>
            <strong className="block text-base font-semibold tabular-nums">{at.value >= 2_000_000 ? 'Over $2 million' : `About ${usd(Math.round(at.value / 1000) * 1000)}`}</strong>
            <span className="block text-soft">{Math.round(shareWithin(area.values, at.value, area.valueIndex) * 100)} of 100 homes cost this or less</span>
            <span className="block text-soft">{at.on ? `${usd(price - at.value)} under your limit` : `${usd(at.value - price)} past your limit`}</span>
          </Readout>
        )}
      </div>
    </figure>
  )
})
